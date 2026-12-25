import { describe, expect, it } from 'vitest';
import { buildDebtBill, fillDebtBillMessage } from './debtBill';
import { bankNote } from './text';

const item = (name: string, qty: number, toppings: string[] = []) => ({ name, qty, toppings });
const unpaid = [
  { id: 'e', code: 'B03', paid_at: '2026-12-24T11:40:00Z', total: 45_000, items: [item('Cơm gà chiên mắm', 1), item('Trà đá', 1)] },
  { id: 'a', code: '3F5', paid_at: '2026-12-08T04:42:00Z', total: 105_000, items: [item('Cơm gà chiên mắm', 3)] },
  { id: 'd', code: 'A12', paid_at: '2026-12-23T17:20:00Z', total: 45_000, items: [item('Cơm gà xối mỡ', 1, ['trứng'])] },
];
const NOW = new Date('2026-12-25T03:30:00Z');

describe('bill nợ', () => {
  it('các đơn chưa trả cũ nhất trước: ngày ghi nợ (giờ VN), mã, món kèm số lượng, tiền; dư nợ = tổng', () => {
    const bill = buildDebtBill({ customer: { name: 'Anh Tuấn', description: 'Garage Hòa Bình' }, unpaid, now: NOW });
    expect(bill).toEqual({
      customer: 'Anh Tuấn (Garage Hòa Bình)',
      created_at: '2026-12-25T03:30:00.000Z',
      orders: [
        { date: '08/12', code: '3F5', total: 105_000, lines: ['3 Cơm gà chiên mắm'] },
        { date: '24/12', code: 'A12', total: 45_000, lines: ['1 Cơm gà xối mỡ (trứng)'] }, // 00:20 ngày 24/12 giờ VN
        { date: '24/12', code: 'B03', total: 45_000, lines: ['1 Cơm gà chiên mắm', '1 Trà đá'] },
      ],
      balance: 195_000,
      transfer_note: 'Tra no Anh Tuan',
    });
  });

  it('khách đã trả hết ⇒ không đơn, dư nợ 0', () => {
    const bill = buildDebtBill({ customer: { name: 'Cô Mai', description: null }, unpaid: [], now: NOW });
    expect(bill).toMatchObject({ customer: 'Cô Mai', orders: [], balance: 0 });
  });

  it('nội dung chuyển khoản: bỏ dấu, bỏ ký tự lạ, gọn khoảng trắng, tối đa 25 ký tự', () => {
    expect(buildDebtBill({ customer: { name: 'Đặng Thị Ánh Nguyệt (chợ)', description: null }, unpaid: [] }).transfer_note).toBe('Tra no Dang Thi Anh Nguye');
    expect(bankNote('  Đơn #Xôi-gà   số 1 ')).toBe('Don Xoiga so 1');
    expect(bankNote('a'.repeat(30))).toHaveLength(25);
    expect(bankNote('Tra no Nguyen Thi Hoa Mai X')).toBe('Tra no Nguyen Thi Hoa Mai'); // không để khoảng trắng cuối
  });
});

describe('mẫu tin bill nợ', () => {
  const values = { khach: ' Anh Tuấn ', du_no: 355_000, quan: 'Cơm gà Lão Đại' };

  it('thay {khach} {du_no} {quan}, mọi chỗ xuất hiện', () => {
    expect(fillDebtBillMessage('Chào {khach}, {quan} gửi bill nợ, tổng còn {du_no}. Cảm ơn {khach}!', values)).toBe(
      'Chào Anh Tuấn, Cơm gà Lão Đại gửi bill nợ, tổng còn 355.000. Cảm ơn Anh Tuấn!',
    );
  });

  it('ô lạ giữ nguyên; giá trị có dấu ngoặc không bị thay tiếp', () => {
    expect(fillDebtBillMessage('{khach} {abc} {DU_NO} {du_no', values)).toBe('Anh Tuấn {abc} {DU_NO} {du_no');
    expect(fillDebtBillMessage('{khach} nợ {du_no}', { ...values, khach: '{du_no}' })).toBe('{du_no} nợ 355.000');
  });

  it('mẫu không có ô nào ⇒ giữ nguyên', () => {
    expect(fillDebtBillMessage('Quét mã giúp quán nhé', values)).toBe('Quét mã giúp quán nhé');
  });
});
