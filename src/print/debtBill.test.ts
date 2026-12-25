import { describe, expect, it } from 'vitest';
import { buildDebtBill } from '@/domain/debtBill';
import { layoutBill, linesToText, sampleDoc } from './layout';
import { layoutDebtBill } from './debtBill';
import { DEFAULT_TEMPLATE, normalizeTemplate, type Line } from './types';
import { parseTlv, readVietQr } from './vietqr';

const MB = '00020101021138570010A000000727012700069704220113VQRQABKZR65680208QRIBFTTA53037045802VN62290107NPS68690814MBTSW25021738963046F71';
const TZ = 'Asia/Ho_Chi_Minh';
const tpl = normalizeTemplate({ ...DEFAULT_TEMPLATE, shop_name: 'Cơm gà Lão Đại', phone: '0909 123 456', address: '25 Lê Lợi', pay_qr: MB });
const bill = buildDebtBill({
  customer: { name: 'Anh Tuấn', description: 'Garage Hòa Bình' },
  unpaid: [
    { id: 'a', code: 'A12', paid_at: '2026-12-24T04:20:00Z', total: 45_000, items: [{ name: 'Cơm gà xối mỡ', qty: 1, toppings: ['trứng'] }] },
    { id: 'b', code: 'B03', paid_at: '2026-12-24T11:40:00Z', total: 50_000, items: [{ name: 'Cơm gà chiên mắm', qty: 1, toppings: [] }, { name: 'Trà đá', qty: 2, toppings: [] }] },
  ],
  now: new Date('2026-12-25T03:30:00Z'),
});
const field = (payload: string, id: string) => parseTlv(payload)!.find((f) => f.id === id)?.value;

describe('ảnh bill nợ', () => {
  it('quán, khách, ngày lập, đơn chưa trả kèm món, dư nợ đậm, QR', () => {
    const lines = layoutDebtBill({ bill, template: tpl, tz: TZ });
    expect(linesToText(lines)).toMatchInlineSnapshot(`
      "Cơm gà Lão Đại
      ĐT: 0909 123 456
      25 Lê Lợi
      ---
      BILL NỢ
      Anh Tuấn (Garage Hòa Bình)
      Ngày lập: 25/12/2026 10:30
      - - -
      24/12 · #A12 | 45.000
         1 Cơm gà xối mỡ (trứng)
      24/12 · #B03 | 50.000
         1 Cơm gà chiên mắm
         2 Trà đá
      ---
      DƯ NỢ (2 đơn) | 95.000
      ---
      [QR]
      Quét mã để chuyển khoản
      Nội dung: Tra no Anh Tuan

      Cảm ơn quý khách!"
    `);
    expect(lines.find((l) => l.type === 'row' && l.left.startsWith('DƯ NỢ'))).toMatchObject({ size: 'large', bold: true });
  });

  it('QR: đúng tài khoản của quán, số tiền = dư nợ, nội dung "Tra no …", CRC hợp lệ', () => {
    const qr = layoutDebtBill({ bill, template: tpl, tz: TZ }).find((l): l is Extract<Line, { type: 'qr' }> => l.type === 'qr')!;
    expect(readVietQr(qr.data)).toEqual(readVietQr(MB));
    expect(field(qr.data, '54')).toBe('95000');
    expect(parseTlv(field(qr.data, '62')!)!.find((f) => f.id === '08')?.value).toBe('Tra no Anh Tuan');
  });

  it('chưa có QR trong Mẫu in / dư nợ 0 ⇒ không có QR; mẫu trống tên quán ⇒ bắt đầu từ BILL NỢ', () => {
    const noQr = linesToText(layoutDebtBill({ bill, template: normalizeTemplate({ ...tpl, pay_qr: '' }), tz: TZ }));
    expect(noQr).not.toContain('[QR]');
    expect(noQr).not.toContain('Nội dung');
    const empty = buildDebtBill({ customer: { name: 'Cô Mai', description: null }, unpaid: [] });
    expect(linesToText(layoutDebtBill({ bill: empty, template: tpl, tz: TZ }))).not.toContain('[QR]');
    const bare = normalizeTemplate({ ...DEFAULT_TEMPLATE, shop_name: ' ' });
    expect(linesToText(layoutDebtBill({ bill, template: bare, tz: TZ })).split('\n')[0]).toBe('BILL NỢ');
  });

  it('bill bán hàng giữ luật cũ: không có nợ, không có tên khách', () => {
    const text = linesToText(layoutBill({ doc: sampleDoc(new Date('2026-12-25T03:30:00Z')), template: tpl, tz: TZ }));
    expect(text).not.toMatch(/nợ/i);
    expect(text).not.toContain('Anh Tuấn');
  });
});
