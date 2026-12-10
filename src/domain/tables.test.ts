import { describe, expect, it } from 'vitest';
import { firstFreeTable, missingTable, tableChoices } from './tables';
import type { DiningTable, Order } from './types';

const t = (name: string, sort: number, active = true): DiningTable => ({ id: `t-${name}`, tablet_profile_id: 'tab-a', name, sort, active });
const TABLES = [t('3', 3), t('1', 1), t('2', 2), t('An', 0, false), t('4', 4)];
type O = Pick<Order, 'id' | 'dine_type' | 'table_no' | 'status' | 'created_at'>;
const o = (id: string, p: Partial<O>): O => ({ id, dine_type: 'dinein', table_no: null, status: 'open', created_at: '2026-12-10T03:00:00Z', ...p });

describe('bàn trong giỏ', () => {
  it('bảng chọn bàn: bàn đang dùng theo thứ tự, trạng thái theo đơn đang mở ghép theo tên', () => {
    const orders = [
      o('a', { table_no: '1' }),
      o('b', { table_no: ' 2 ', status: 'served' }),
      o('c', { table_no: '3', dine_type: 'takeaway' }), // không phải Tại chỗ ⇒ không chiếm bàn
      o('d', { table_no: '4', status: 'paid' }), // đã đóng ⇒ không chiếm bàn
      o('e', { table_no: 'An' }), // bàn đã ẩn ⇒ không có ô
    ];
    expect(tableChoices(TABLES, orders)).toEqual([
      { name: '1', state: 'serve' },
      { name: '2', state: 'pay' },
      { name: '3', state: 'empty' },
      { name: '4', state: 'empty' },
    ]);
  });

  it('một bàn nhiều đơn ⇒ theo đơn cũ nhất; đơn đang sửa không chiếm bàn của chính nó', () => {
    const orders = [o('new', { table_no: '1', created_at: '2026-12-10T04:00:00Z' }), o('old', { table_no: '1', status: 'served' })];
    expect(tableChoices(TABLES, orders)[0]).toEqual({ name: '1', state: 'pay' });
    expect(tableChoices(TABLES, [o('self', { table_no: '1' })], 'self')[0]).toEqual({ name: '1', state: 'empty' });
  });

  it('bàn trống đầu tiên theo thứ tự chủ đặt; hết bàn trống ⇒ null', () => {
    expect(firstFreeTable(tableChoices(TABLES, [o('a', { table_no: '1' })]))).toBe('2');
    expect(
      firstFreeTable(
        tableChoices(
          TABLES,
          ['1', '2', '3', '4'].map((n) => o(n, { table_no: n })),
        ),
      ),
    ).toBeNull();
    expect(firstFreeTable([])).toBeNull();
  });

  it('Tại chỗ thiếu bàn ⇒ chặn; Mang về / Ship không cần bàn', () => {
    expect(missingTable({ dine_type: 'dinein', table_no: null })).toBe(true);
    expect(missingTable({ dine_type: 'dinein', table_no: '  ' })).toBe(true);
    expect(missingTable({ dine_type: 'dinein' })).toBe(true);
    expect(missingTable({ dine_type: 'dinein', table_no: '3' })).toBe(false);
    expect(missingTable({ dine_type: 'takeaway', table_no: null })).toBe(false);
    expect(missingTable({ dine_type: 'delivery', table_no: null })).toBe(false);
  });
});
