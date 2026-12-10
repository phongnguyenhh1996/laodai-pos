import { describe, expect, it } from 'vitest';
import { canHideTable, cleanTableName, firstFreeTable, missingTable, nextTableNames, nextTableSort, tableChoices, tableNameProblem } from './tables';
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

describe('card Bàn ở Sửa quầy', () => {
  it('tên bàn: gọn khoảng trắng, bắt buộc, tối đa 10 ký tự, không trùng bàn đang dùng khác (không phân biệt hoa thường)', () => {
    expect(cleanTableName('  Bàn   VIP ')).toBe('Bàn VIP');
    expect(tableNameProblem('', TABLES, null)).toBe('Nhập tên bàn');
    expect(tableNameProblem('12345678901', TABLES, null)).toBe('Tên bàn tối đa 10 ký tự');
    expect(tableNameProblem('3', TABLES, null)).toBe('Đã có bàn “3”');
    expect(tableNameProblem('3', TABLES, 't-3')).toBeNull(); // đổi tên chính nó
    expect(tableNameProblem('an', TABLES, null)).toBeNull(); // bàn "An" đã ẩn ⇒ không giữ tên
    expect(tableNameProblem('an', [...TABLES, t('AN', 9)], null)).toBe('Đã có bàn “AN”');
  });

  it('thêm nhanh: tên nối tiếp số lớn nhất của bàn đang dùng; thứ tự sau mọi bàn', () => {
    expect(nextTableNames(TABLES, 3)).toEqual(['5', '6', '7']);
    expect(nextTableNames([t('20', 1, false), t('2', 2), t('Sân', 3)], 2)).toEqual(['3', '4']);
    expect(nextTableNames([t('Sân', 1)], 2)).toEqual(['1', '2']);
    expect(nextTableNames(TABLES, 0)).toEqual([]);
    expect(nextTableSort(TABLES)).toBe(5);
    expect(nextTableSort([])).toBe(1);
  });

  it('chặn ẩn bàn đang dùng cuối cùng của quầy', () => {
    expect(canHideTable(TABLES, 't-1')).toBe(true);
    expect(canHideTable([t('1', 1), t('2', 2, false)], 't-1')).toBe(false);
  });
});
