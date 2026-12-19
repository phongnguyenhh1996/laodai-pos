import { describe, expect, it } from 'vitest';
import { customerBalance, customerLabel, customerSubtitle, debtItemsText, filterDebtRows, findSamePhone, maskPhone, searchCustomers, openDebtOrders, debtPaymentProblem, debtBalances, rootCustomerId, suggestCustomers, totalDebt, transferDebt, type DebtOrder } from './debt';
import { foldVietnamese } from './text';
import type { Customer } from './types';

const C = (id: string, name: string, description: string | null = null, merged_into_id: string | null = null, phone: string | null = null): Customer =>
  ({ id, name, description, phone, address: null, merged_into_id, hidden_at: null });

const customers = [
  C('c1', 'Dũng', 'giáo viên'),
  C('c2', 'Dũng', 'phường B'),
  C('c3', 'Cô Hoa', '20 Lê Lợi', null, '0909 123 456'),
  C('c4', 'Dung cũ', null, 'c1'),
  C('c5', 'Đào', 'chợ'),
];

const debtOrder = (id: string, customer_id: string, total: number, extra: Partial<DebtOrder> = {}): DebtOrder =>
  ({ id, status: 'paid', payment_method: 'debt', customer_id, total, ...extra });

const orders: DebtOrder[] = [
  debtOrder('o1', 'c1', 30_000),
  debtOrder('o2', 'c2', 25_000),
  debtOrder('o3', 'c2', 15_000),
  debtOrder('o4', 'c4', 10_000), // khách đã gộp vào c1
  debtOrder('o5', 'c1', 99_000, { payment_method: 'cash' }),
  debtOrder('o6', 'c1', 99_000, { status: 'deleted' }),
];
const payments = [{ customer_id: 'c2', amount: 20_000 }, { customer_id: 'c4', amount: 5_000 }];

describe('debt', () => {
  it('dư nợ = Σ đơn ghi nợ − Σ đã trả, tính trên khách gốc', () => {
    const b = debtBalances(customers, orders, payments);
    expect(b.get('c1')).toBe(30_000 + 10_000 - 5_000);
    expect(b.get('c2')).toBe(25_000 + 15_000 - 20_000);
    expect(b.get('c3')).toBe(0);
    expect(b.has('c4')).toBe(false);
    expect(customerBalance(customers, orders, payments, 'c4')).toBe(35_000);
  });

  it('khách gốc: đi theo chuỗi gộp và chống vòng lặp', () => {
    const chain = [C('a', 'A', null, 'b'), C('b', 'B', null, 'c'), C('c', 'C')];
    expect(rootCustomerId(chain, 'a')).toBe('c');
    const loop = [C('x', 'X', null, 'y'), C('y', 'Y', null, 'x')];
    expect(['x', 'y']).toContain(rootCustomerId(loop, 'x'));
    expect(rootCustomerId(chain, 'unknown')).toBe('unknown');
  });

  it('chuyển khoản nợ sang khách khác: tổng nợ toàn hệ thống không đổi', () => {
    const before = debtBalances(customers, orders, payments);
    const moved = transferDebt(orders, ['o2'], 'c1');
    const after = debtBalances(customers, moved, payments);
    expect(totalDebt(after)).toBe(totalDebt(before));
    expect(after.get('c1')).toBe(before.get('c1')! + 25_000);
    expect(after.get('c2')).toBe(before.get('c2')! - 25_000);
    expect(orders.find((o) => o.id === 'o2')!.customer_id).toBe('c2'); // không sửa mảng gốc
  });

  it('chỉ chuyển được đơn ghi nợ đã thanh toán', () => {
    expect(() => transferDebt(orders, ['o5'], 'c2')).toThrow();
    expect(() => transferDebt(orders, ['o6'], 'c2')).toThrow();
    expect(() => transferDebt(orders, ['nope'], 'c2')).toThrow();
  });

  it('gợi ý khách: không phân biệt dấu, khớp cả mô tả, bỏ khách đã gộp', () => {
    expect(suggestCustomers(customers, 'dung').map(customerLabel)).toEqual(['Dũng (giáo viên)', 'Dũng (phường B)']);
    expect(suggestCustomers(customers, 'giao vien').map((c) => c.id)).toEqual(['c1']);
    expect(suggestCustomers(customers, 'le loi').map((c) => c.id)).toEqual(['c3']);
    expect(suggestCustomers(customers, 'dao').map((c) => c.id)).toEqual(['c5']);
    expect(suggestCustomers(customers, 'hoa').map((c) => c.id)).toEqual(['c3']); // khớp từ thứ 2 của tên
    expect(suggestCustomers(customers, 'oa').map((c) => c.id)).toEqual(['c3']); // khớp giữa tên
    expect(suggestCustomers(customers, '123').map((c) => c.id)).toEqual(['c3']); // SĐT
    expect(suggestCustomers(customers, 'cu')).toEqual([]); // "Dung cũ" đã gộp
    expect(suggestCustomers(customers, '   ')).toEqual([]);
    expect(suggestCustomers(customers, 'zzz')).toEqual([]);
  });

  it('nhãn khách', () => {
    expect(customerLabel({ name: 'Dũng', description: 'giáo viên' })).toBe('Dũng (giáo viên)');
    expect(customerLabel({ name: 'Lan', description: null })).toBe('Lan');
  });

  it('foldVietnamese', () => {
    expect(foldVietnamese('  ĐÀO   Thị  Dũng ')).toBe('dao thi dung');
  });

  it('thu nợ: số tiền nguyên dương, không vượt dư nợ', () => {
    expect(debtPaymentProblem(50_000, 120_000)).toBeNull();
    expect(debtPaymentProblem(120_000, 120_000)).toBeNull();
    expect(debtPaymentProblem(120_001, 120_000)).toMatch('lớn hơn dư nợ');
    expect(debtPaymentProblem(null, 120_000)).toMatch('Nhập số tiền');
    expect(debtPaymentProblem(0, 120_000)).toMatch('Nhập số tiền');
    expect(debtPaymentProblem(1.5, 120_000)).toMatch('Nhập số tiền');
    expect(debtPaymentProblem(10_000, 0)).toMatch('không còn nợ');
  });
});

describe('khách ẩn và danh sách Sổ nợ', () => {
  const hide = (c: Customer): Customer => ({ ...c, hidden_at: '2026-12-15T03:00:00Z' });
  const list = [C('a', 'Dũng', 'giáo viên'), hide(C('b', 'Dũng', 'phường B', null, '0909 123 456')), C('c', 'Cô Hoa')];
  const rows = [
    { customer: list[0], balance: 50_000 },
    { customer: list[1], balance: 0 },
    { customer: list[2], balance: 0 },
  ];
  const ids = (xs: typeof rows) => xs.map((r) => r.customer.id);

  it('chỗ chọn khách không gợi ý khách ẩn (tên, mô tả, SĐT); Sổ nợ của chủ vẫn tìm được', () => {
    expect(suggestCustomers(list, 'dung').map((c) => c.id)).toEqual(['a']);
    expect(suggestCustomers(list, 'phuong b')).toEqual([]);
    expect(suggestCustomers(list, '0909')).toEqual([]);
    expect(searchCustomers(list, 'dung').map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('khách ẩn không chiếm chỗ trong số gợi ý tối đa', () => {
    expect(suggestCustomers([hide(C('x', 'An')), C('y', 'An')], 'an', 1).map((c) => c.id)).toEqual(['y']);
  });

  it('lọc Tất cả (không gồm khách ẩn) / Đang nợ / Đã ẩn, kèm ô tìm; giữ thứ tự', () => {
    expect(ids(filterDebtRows(rows, 'all'))).toEqual(['a', 'c']);
    expect(ids(filterDebtRows(rows, 'owing'))).toEqual(['a']);
    expect(ids(filterDebtRows(rows, 'hidden'))).toEqual(['b']);
    expect(ids(filterDebtRows(rows, 'all', 'dung'))).toEqual(['a']);
    expect(ids(filterDebtRows(rows, 'hidden', 'dung'))).toEqual(['b']);
    expect(ids(filterDebtRows(rows, 'owing', 'hoa'))).toEqual([]);
    expect(ids(filterDebtRows([...rows].reverse(), 'all', '  '))).toEqual(['c', 'a']);
  });

  it('dòng phụ: chưa từng nợ không ghi "Đã trả hết"; ngày trả theo giờ VN', () => {
    const c = { description: 'giáo viên', phone: '0903 123 812' };
    expect(customerSubtitle(c, 0, undefined)).toBe('giáo viên · 0903 ••• 812');
    expect(customerSubtitle(c, 50_000, '2026-12-13T18:00:00Z')).toBe('giáo viên · 0903 ••• 812');
    expect(customerSubtitle(c, 0, '2026-12-13T18:00:00Z')).toBe('giáo viên · Đã trả hết · 14/12');
    expect(customerSubtitle({ description: null, phone: null }, 0, undefined)).toBe('');
    expect(maskPhone('12345')).toBe('12345');
  });

  it('trùng SĐT: chỉ so chữ số; bỏ chính khách đó, khách đã gộp và số trống; ưu tiên khách đang hiện', () => {
    const P = (id: string, phone: string | null, merged: string | null = null) => C(id, id, null, merged, phone);
    const all = [P('a', '0909 123 456'), P('b', '0911.222.333'), P('m', '0933', 'a'), P('n', null)];
    expect(findSamePhone(all, '0909-123-456', 'b')?.id).toBe('a');
    expect(findSamePhone(all, '0909123456', 'a')).toBeNull();
    expect(findSamePhone(all, '0933', 'b')).toBeNull();
    expect(findSamePhone(all, ' ', 'b')).toBeNull();
    expect(findSamePhone([hide(P('x', '0909')), P('y', '0909')], '0909', 'z')?.id).toBe('y');
    expect(findSamePhone([hide(P('x', '0909'))], '0909', 'z')?.id).toBe('x');
  });
});

describe('khoản còn nợ', () => {
  const o = (id: string, paid_at: string, total: number) => ({ id, code: id.toUpperCase(), paid_at, total, items: [] });
  it('tiền đã trả trừ vào đơn cũ nhất trước; mới nhất ở trên', () => {
    const orders = [o('b', '2026-11-18T01:00:00Z', 30_000), o('a', '2026-11-17T01:00:00Z', 20_000), o('c', '2026-11-19T01:00:00Z', 10_000)];
    expect(openDebtOrders(orders, 0).map((x) => [x.id, x.remaining])).toEqual([['c', 10_000], ['b', 30_000], ['a', 20_000]]);
    expect(openDebtOrders(orders, 25_000).map((x) => [x.id, x.remaining])).toEqual([['c', 10_000], ['b', 25_000]]);
    expect(openDebtOrders(orders, 60_000)).toEqual([]);
  });
  it('món: số lượng + tên + topping', () => {
    expect(debtItemsText([{ name: 'Xôi gà', qty: 2, toppings: ['trứng', 'chả'] }, { name: 'Trà đá', qty: 1, toppings: [] }])).toBe('2 Xôi gà (trứng, chả), 1 Trà đá');
  });
});
