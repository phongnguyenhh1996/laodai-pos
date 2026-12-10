import { describe, expect, it } from 'vitest';
import {
  QUEUE_SECTIONS,
  buildQueue,
  filterQueue,
  orderTag,
  queueCards,
  queueCounts,
  sectionSummary,
  tableCells,
  waitColor,
  type QueueFilter,
} from './queue';
import type { DiningTable } from './types';
import { order } from './fixtures';

const S = { wait_yellow_min: 5, wait_red_min: 10 };
const T0 = Date.parse('2026-11-17T23:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

describe('queue', () => {
  it('xếp theo created_at tăng dần, "Chờ ra món" trước "Chờ thanh toán"', () => {
    const o1 = order({ created_at: at(2), status: 'served' });
    const o2 = order({ created_at: at(1) });
    const o3 = order({ created_at: at(0), status: 'served' });
    const o4 = order({ created_at: at(3) });
    const q = buildQueue([o1, o2, o3, o4], at(4), S);
    expect(q.serve.map((c) => c.order.id)).toEqual([o2.id, o4.id]);
    expect(q.pay.map((c) => c.order.id)).toEqual([o3.id, o1.id]);
  });

  it('cùng giờ tạo thì theo device_seq', () => {
    const a = order({ created_at: at(0), device_seq: 9 });
    const b = order({ created_at: at(0), device_seq: 3 });
    expect(buildQueue([a, b], at(1), S).serve.map((c) => c.order.id)).toEqual([b.id, a.id]);
  });

  it('đơn paid/deleted không hiện', () => {
    const os = [0, 1, 2, 3].map((m) => order({ created_at: at(m) }));
    const after = os.map((o, i) => (i === 1 ? { ...o, status: 'paid' as const } : i === 2 ? { ...o, status: 'deleted' as const } : o));
    const q = buildQueue(after, at(5), S);
    expect(q.serve.map((c) => c.order.id)).toEqual([os[0].id, os[3].id]);
  });

  it('màu theo thời gian chờ, ngưỡng lấy từ cài đặt', () => {
    const o = order({ created_at: at(0) });
    expect(waitColor(o, at(4.99), S)).toBe('normal');
    expect(waitColor(o, at(5), S)).toBe('yellow');
    expect(waitColor(o, at(9.99), S)).toBe('yellow');
    expect(waitColor(o, at(10), S)).toBe('red');
    const custom = { wait_yellow_min: 2, wait_red_min: 3 };
    expect(waitColor(o, at(2), custom)).toBe('yellow');
    expect(waitColor(o, at(3), custom)).toBe('red');
  });

  it('đơn đã ra món không đổi màu', () => {
    const o = order({ created_at: at(0), status: 'served' });
    expect(waitColor(o, at(60), S)).toBe('none');
    const q = buildQueue([o], at(60), S);
    expect(q.pay[0].color).toBe('none');
    expect(q.pay[0].waitMinutes).toBe(60);
  });

  it('chip / mục theo loại đơn: giữ thứ tự chờ ra món trước, cũ nhất trước; số đếm từng chip', () => {
    const p1 = order({ created_at: at(0), status: 'served', dine_type: 'dinein' });
    const s1 = order({ created_at: at(1) });
    const s2 = order({ created_at: at(2), dine_type: 'dinein' });
    const d1 = order({ created_at: at(3), dine_type: 'delivery' });
    const q = buildQueue([s2, p1, d1, s1], at(4), S);
    const ids = (f: QueueFilter) => filterQueue(queueCards(q), f).map((c) => c.order.id);
    expect(ids('all')).toEqual([s1.id, s2.id, d1.id, p1.id]);
    expect(ids('takeaway')).toEqual([s1.id]);
    expect(ids('dinein')).toEqual([s2.id, p1.id]);
    expect(ids('delivery')).toEqual([d1.id]);
    expect(queueCounts(q)).toEqual({ all: 4, takeaway: 1, dinein: 2, delivery: 1 });
    expect(queueCounts(buildQueue([], at(0), S))).toEqual({ all: 0, takeaway: 0, dinein: 0, delivery: 0 });
    expect(QUEUE_SECTIONS).toEqual(['takeaway', 'dinein', 'delivery']);
  });

  it('tóm tắt mục thu gọn', () => {
    const q = buildQueue([order({ created_at: at(0) }), order({ created_at: at(1) }), order({ created_at: at(2), status: 'served' })], at(3), S);
    expect(sectionSummary(queueCards(q))).toBe('3 đơn · 2 chờ ra món');
    expect(sectionSummary(q.pay)).toBe('1 đơn');
    expect(sectionSummary([])).toBe('0 đơn');
  });

  describe('lưới bàn', () => {
    const t = (name: string, sort: number, active = true): DiningTable => ({ id: `t-${name}`, tablet_profile_id: 'tab-a', name, sort, active });
    const TABLES = [t('2', 2), t('1', 1), t('An', 3, false), t('3', 3)];

    it('bàn đang dùng theo thứ tự chủ đặt; ghép đơn Tại chỗ theo tên; bàn khác trống', () => {
      const a = order({ dine_type: 'dinein', table_no: '2', created_at: at(0) });
      const take = order({ dine_type: 'takeaway', table_no: '1', created_at: at(0) }); // không phải Tại chỗ ⇒ không chiếm bàn
      const { cells, extra } = tableCells(TABLES, queueCards(buildQueue([a, take], at(1), S)));
      expect(cells.map((c) => [c.table.name, c.card?.order.id ?? null])).toEqual([
        ['1', null],
        ['2', a.id],
        ['3', null],
      ]);
      expect(extra).toEqual([]);
    });

    it('nhiều đơn một bàn ⇒ ô lấy đơn cũ nhất (kể cả đơn đã ra món); đơn không khớp bàn nằm ở extra', () => {
      const old = order({ dine_type: 'dinein', table_no: '1', created_at: at(0), status: 'served' });
      const newer = order({ dine_type: 'dinein', table_no: ' 1 ', created_at: at(1) });
      const none = order({ dine_type: 'dinein', created_at: at(2) });
      const hidden = order({ dine_type: 'dinein', table_no: 'An', created_at: at(3) });
      const { cells, extra } = tableCells(TABLES, queueCards(buildQueue([newer, none, old, hidden], at(4), S)));
      expect(cells[0].card?.order.id).toBe(old.id);
      expect(extra.map((c) => c.order.id)).toEqual([newer.id, none.id, hidden.id]);
    });
  });

  it('nhãn thẻ đơn: "Bàn 3 · nhãn", chỉ bàn, chỉ nhãn, hoặc tên loại đơn', () => {
    expect(orderTag({ dine_type: 'dinein', table_no: '3', label: 'áo xanh' })).toBe('Bàn 3 · áo xanh');
    expect(orderTag({ dine_type: 'dinein', table_no: '3', label: ' ' })).toBe('Bàn 3');
    expect(orderTag({ dine_type: 'dinein', table_no: null, label: null })).toBe('Tại chỗ');
    expect(orderTag({ dine_type: 'takeaway', table_no: '3', label: 'một' })).toBe('một');
    expect(orderTag({ dine_type: 'delivery', table_no: null, label: null })).toBe('Ship');
  });
});
