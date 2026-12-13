import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { layoutBill, linesToText, sampleDoc } from './layout';
import { PAPER_WIDTH, planTicket } from './render';
import { DEFAULT_TEMPLATE, normalizeTemplate } from './types';
import { crc16, describeVietQr, parseTlv, readVietQr, vietQrWithAmount } from './vietqr';

// Mã tĩnh MB Bank thật của quán (tài khoản ảo, không có số tiền).
const MB = '00020101021138570010A000000727012700069704220113VQRQABKZR65680208QRIBFTTA53037045802VN62290107NPS68690814MBTSW25021738963046F71';

const field = (s: string, id: string) => parseTlv(s)!.find((f) => f.id === id)?.value;

describe('VietQR', () => {
  it('đọc mã tĩnh: đúng CRC, ngân hàng, tài khoản', () => {
    expect(crc16(MB.slice(0, -4))).toBe('6F71');
    const info = readVietQr(MB)!;
    expect(info).toEqual({ bin: '970422', bank: 'MB Bank', account: 'VQRQABKZR6568' });
    expect(describeVietQr(info)).toBe('MB Bank · ****6568');
  });

  it('từ chối mã sai CRC, chuỗi lạ, mã không phải chuyển khoản NAPAS', () => {
    expect(readVietQr(MB.slice(0, -4) + '0000')).toBeNull();
    expect(readVietQr('https://example.com')).toBeNull();
    expect(readVietQr('')).toBeNull();
    const noNapas = MB.replace('A000000727', 'A000000999');
    expect(readVietQr(noNapas.slice(0, -4) + crc16(noNapas.slice(0, -4)))).toBeNull();
  });

  it('gắn số tiền + nội dung: giữ tài khoản và trường của ngân hàng, mã động, CRC mới hợp lệ', () => {
    const out = vietQrWithAmount(MB, 77000, 'A30');
    expect(readVietQr(out)).toEqual(readVietQr(MB));
    expect(field(out, '01')).toBe('12');
    expect(field(out, '38')).toBe(field(MB, '38'));
    expect(field(out, '54')).toBe('77000');
    expect(field(out, '53')).toBe('704');
    const extra = parseTlv(field(out, '62')!)!;
    expect(extra).toEqual([
      { id: '01', value: 'NPS6869' },
      { id: '08', value: 'A30' },
    ]);
    expect(out.startsWith('000201')).toBe(true);
    expect(out.slice(-8, -4)).toBe('6304');
  });

  it('nội dung bỏ dấu, ký tự lạ, tối đa 25 ký tự; số tiền 0 thì không có trường 54', () => {
    const out = vietQrWithAmount(MB, 0, 'Đơn #Xôi-gà '.repeat(5));
    expect(field(out, '54')).toBeUndefined();
    const note = parseTlv(field(out, '62')!)!.find((f) => f.id === '08')!.value;
    expect(note).toMatch(/^[A-Za-z0-9 ]{1,25}$/);
    expect(note.startsWith('Don Xoiga')).toBe(true);
  });

  it('mẫu in: chỉ giữ pay_qr hợp lệ', () => {
    expect(normalizeTemplate({ pay_qr: MB }).pay_qr).toBe(MB);
    expect(normalizeTemplate({ pay_qr: 'rác' }).pay_qr).toBe('');
    expect(normalizeTemplate({}).pay_qr).toBe('');
  });
});

describe('QR trên bill', () => {
  const doc = sampleDoc(new Date('2026-11-20T00:15:00Z'));
  const tpl = normalizeTemplate({ ...DEFAULT_TEMPLATE, pay_qr: MB });

  it('in QR sau TỔNG, mang số tiền Tổng + mã đơn; tắt / chưa có mã thì không in', () => {
    const lines = layoutBill({ doc, template: tpl });
    const qr = lines.find((l) => l.type === 'qr');
    expect(qr?.type === 'qr' && field(qr.data, '54')).toBe(String(doc.total));
    const text = linesToText(lines);
    expect(text.indexOf('[QR]')).toBeGreaterThan(text.indexOf('TỔNG'));
    expect(text).toContain('Quét mã để chuyển khoản');
    expect(linesToText(layoutBill({ doc, template: { ...tpl, bill: { ...tpl.bill, pay_qr: false } } }))).not.toContain('[QR]');
    expect(linesToText(layoutBill({ doc, template: normalizeTemplate({}) }))).not.toContain('[QR]');
  });

  it('chỉ in QR khi đơn trả bằng chuyển khoản (tiền mặt / nợ / chưa trả / server cũ thì không)', () => {
    expect(linesToText(layoutBill({ doc: { ...doc, transfer: false }, template: tpl }))).not.toContain('[QR]');
    const { transfer: _omit, ...oldServer } = doc;
    expect(linesToText(layoutBill({ doc: oldServer, template: tpl }))).not.toContain('[QR]');
    expect(linesToText(layoutBill({ doc: { ...doc, transfer: true }, template: tpl }))).toContain('[QR]');
  });

  it('đơn ship: luôn in QR (kể cả chưa trả / tiền mặt); khách, SĐT, địa chỉ in trước món, thiếu dòng nào bỏ dòng đó', () => {
    const ship = { ...doc, dine_type: 'delivery' as const, transfer: false, ship_name: 'Dũng', ship_phone: '0909000111', ship_address: '12 Lê Lợi' };
    const text = linesToText(layoutBill({ doc: ship, template: tpl }));
    expect(text).toContain('[QR]');
    expect(text).toContain('- - -\nKhách: Dũng\nSĐT: 0909000111\nĐịa chỉ: 12 Lê Lợi\n- - -\n2 x Xôi gà');
    const bare = linesToText(layoutBill({ doc: { ...ship, ship_name: null, ship_phone: null }, template: tpl }));
    expect(bare).toContain('Địa chỉ: 12 Lê Lợi');
    expect(bare).not.toMatch(/Khách:|SĐT:/);
    expect(linesToText(layoutBill({ doc: ship, template: { ...tpl, bill: { ...tpl.bill, pay_qr: false } } }))).not.toContain('[QR]');
    // Đơn không phải ship: không in khối khách dù dữ liệu lọt vào.
    expect(linesToText(layoutBill({ doc: { ...ship, dine_type: 'takeaway' }, template: tpl }))).not.toMatch(/Khách:|SĐT:|Địa chỉ:/);
  });

  it('ảnh QR vẽ ra quét lại được đúng chuỗi', () => {
    const lines = layoutBill({ doc, template: tpl });
    const qr = lines.find((l) => l.type === 'qr')!;
    const plan = planTicket([qr], () => 0, 0);
    expect(plan.width).toBe(PAPER_WIDTH);
    const px = new Uint8ClampedArray(plan.width * plan.height * 4).fill(255);
    for (const o of plan.ops) {
      if (o.op !== 'rect') continue;
      for (let y = o.y; y < o.y + o.h; y++) for (let x = o.x; x < o.x + o.w; x++) px.fill(0, (y * plan.width + x) * 4, (y * plan.width + x) * 4 + 3);
    }
    expect(jsQR(px, plan.width, plan.height)?.data).toBe(qr.type === 'qr' ? qr.data : '');
  });
});
