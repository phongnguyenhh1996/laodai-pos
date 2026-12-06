/**
 * VietQR (chuẩn EMVCo QR của NAPAS) cho bill: chủ tải ảnh QR tĩnh của ngân hàng ở Mẫu in, bill in QR đó kèm
 * số tiền = Tổng và nội dung chuyển khoản = mã đơn, nên khách quét là app ngân hàng điền sẵn.
 *
 * Chuỗi gồm các trường TLV: 2 số mã + 2 số độ dài + giá trị. Trường 38 là tài khoản nhận (GUID NAPAS
 * `A000000727`, mã BIN + số tài khoản), 54 là số tiền, 62 là thông tin thêm (62-08: nội dung), 63 là CRC.
 */

export interface Tlv {
  id: string;
  value: string;
}

const NAPAS_GUID = 'A000000727';

/** Mã BIN → tên ngân hàng hay gặp (không có thì hiện BIN). */
const BANKS: Record<string, string> = {
  '970422': 'MB Bank',
  '970436': 'Vietcombank',
  '970415': 'VietinBank',
  '970418': 'BIDV',
  '970405': 'Agribank',
  '970407': 'Techcombank',
  '970416': 'ACB',
  '970432': 'VPBank',
  '970423': 'TPBank',
  '970403': 'Sacombank',
  '970437': 'HDBank',
  '970441': 'VIB',
  '970443': 'SHB',
  '970448': 'OCB',
  '970454': 'Viet Capital Bank',
};

export function parseTlv(s: string): Tlv[] | null {
  const out: Tlv[] = [];
  let i = 0;
  while (i < s.length) {
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(s.slice(i + 2, i + 4)) || i + 4 + len > s.length) return null;
    out.push({ id, value: s.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;

/** CRC-16/CCITT-FALSE (đa thức 0x1021, khởi tạo 0xFFFF), 4 ký tự hex in hoa. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface VietQrInfo {
  bin: string;
  bank: string;
  account: string;
}

/** Đọc mã VietQR; trả null nếu không phải mã chuyển khoản NAPAS hợp lệ (sai CRC, thiếu tài khoản…). */
export function readVietQr(payload: string): VietQrInfo | null {
  if (payload.length > 512) return null;
  const fields = parseTlv(payload);
  if (!fields || fields[0]?.id !== '00') return null;
  const last = fields[fields.length - 1];
  if (last?.id !== '63' || last.value.length !== 4) return null;
  if (crc16(payload.slice(0, -4)) !== last.value.toUpperCase()) return null;
  const acc = fields.find((f) => f.id === '38');
  const sub = acc && parseTlv(acc.value);
  if (!sub || sub.find((f) => f.id === '00')?.value !== NAPAS_GUID) return null;
  const bene = parseTlv(sub.find((f) => f.id === '01')?.value ?? '');
  const bin = bene?.find((f) => f.id === '00')?.value;
  const account = bene?.find((f) => f.id === '01')?.value;
  if (!bin || !account) return null;
  return { bin, bank: BANKS[bin] ?? `Ngân hàng ${bin}`, account };
}

/** Nội dung chuyển khoản: chỉ chữ không dấu, số, khoảng trắng; tối đa 25 ký tự (giới hạn trường 62-08). */
function cleanNote(note: string): string {
  return note
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 25);
}

/**
 * Mã tĩnh → mã động có số tiền + nội dung. Giữ nguyên tài khoản nhận (38) và mọi trường khác của ngân hàng;
 * đổi 01 thành `12` (mã dùng một lần), đặt 54 (số tiền) và 62-08 (nội dung), tính lại CRC.
 */
export function vietQrWithAmount(payload: string, amount: number, note: string): string {
  const fields = parseTlv(payload);
  if (!fields || !readVietQr(payload)) return payload;
  const extra = parseTlv(fields.find((f) => f.id === '62')?.value ?? '') ?? [];
  const cleaned = cleanNote(note);
  const nextExtra = [...extra.filter((f) => f.id !== '08'), ...(cleaned ? [{ id: '08', value: cleaned }] : [])].sort((a, b) => a.id.localeCompare(b.id));
  const keep = fields.filter((f) => !['01', '54', '62', '63'].includes(f.id));
  const amt = Math.round(amount);
  const next: Tlv[] = [
    ...keep,
    { id: '01', value: '12' },
    ...(amt > 0 ? [{ id: '54', value: String(amt) }] : []),
    ...(nextExtra.length ? [{ id: '62', value: nextExtra.map((f) => tlv(f.id, f.value)).join('') }] : []),
  ].sort((a, b) => a.id.localeCompare(b.id));
  const body = next.map((f) => tlv(f.id, f.value)).join('') + '6304';
  return body + crc16(body);
}

/** "MB Bank · ****6568" để chủ nhận ra tài khoản mà không lộ đủ số trên màn. */
export function describeVietQr(info: VietQrInfo): string {
  return `${info.bank} · ****${info.account.slice(-4)}`;
}
