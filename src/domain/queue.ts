import { DINE_LABELS, type DineType, type DiningTable, type Order, type Settings } from './types';
import { sortCatalog } from './catalog';
import { minutesBetween } from './time';

export type WaitColor = 'none' | 'normal' | 'yellow' | 'red';
export type QueueGroup = 'serve' | 'pay';

export interface QueueCard {
  order: Order;
  group: QueueGroup;
  waitMinutes: number;
  color: WaitColor;
}

export interface QueueView {
  serve: QueueCard[];
  pay: QueueCard[];
}

export function waitColor(
  order: Pick<Order, 'status' | 'created_at'>,
  now: Date | string | number,
  settings: Pick<Settings, 'wait_yellow_min' | 'wait_red_min'>,
): WaitColor {
  if (order.status !== 'open') return 'none';
  const m = minutesBetween(order.created_at, now);
  if (m >= settings.wait_red_min) return 'red';
  if (m >= settings.wait_yellow_min) return 'yellow';
  return 'normal';
}

const byCreated = (a: Order, b: Order) =>
  a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.device_seq - b.device_seq;

/**
 * Hàng đợi tablet: "Chờ ra món" (open) trước, "Chờ thanh toán" (served) sau,
 * mỗi nhóm cũ nhất ở trên.
 * Đơn paid/deleted không bao giờ xuất hiện.
 */
export function buildQueue(
  orders: Order[],
  now: Date | string | number,
  settings: Pick<Settings, 'wait_yellow_min' | 'wait_red_min'>,
): QueueView {
  const serve = orders.filter((o) => o.status === 'open').sort(byCreated);
  const pay = orders.filter((o) => o.status === 'served').sort(byCreated);
  const card = (group: QueueGroup) => (order: Order): QueueCard => ({
    order,
    group,
    waitMinutes: Math.max(0, Math.floor(minutesBetween(order.created_at, now))),
    color: waitColor(order, now, settings),
  });
  const serveCards = serve.map(card('serve'));
  const payCards = pay.map(card('pay'));
  return { serve: serveCards, pay: payCards };
}

/** Mục của cột đơn (tablet) / chip lọc (điện thoại): theo loại đơn, thứ tự hiển thị. */
export const QUEUE_SECTIONS: readonly DineType[] = ['takeaway', 'dinein', 'delivery'];

/** Chip lọc của dải đơn trên điện thoại: Tất cả / Mang về / Tại chỗ / Ship. */
export type QueueFilter = 'all' | DineType;

/** Toàn bộ hàng đợi theo thứ tự hiển thị: chờ ra món trước, chờ thanh toán sau, mỗi nhóm cũ nhất trước. */
export function queueCards(view: QueueView): QueueCard[] {
  return [...view.serve, ...view.pay];
}

/**
 * Thẻ thuộc một chip / mục, giữ nguyên thứ tự đưa vào. Nhận cả thẻ mở rộng (vd. thẻ đang rời hàng đợi của UI).
 */
export function filterQueue<T extends QueueCard>(cards: readonly T[], filter: QueueFilter): T[] {
  return filter === 'all' ? [...cards] : cards.filter((c) => c.order.dine_type === filter);
}

/** Số đơn trên mỗi chip / mục. */
export function queueCounts(view: QueueView): Record<QueueFilter, number> {
  const all = queueCards(view);
  const counts: Record<QueueFilter, number> = { all: all.length, takeaway: 0, dinein: 0, delivery: 0 };
  for (const c of all) counts[c.order.dine_type] += 1;
  return counts;
}

/** Tóm tắt của mục đang thu gọn: "3 đơn · 2 chờ ra món" (không có đơn chờ ra món ⇒ chỉ "3 đơn"). */
export function sectionSummary(cards: readonly QueueCard[]): string {
  const serve = cards.filter((c) => c.group === 'serve').length;
  return serve > 0 ? `${cards.length} đơn · ${serve} chờ ra món` : `${cards.length} đơn`;
}

/** Ô bàn của cột đơn: bàn + đơn đang mở ở bàn đó (null = bàn trống). */
export interface TableCell<T extends QueueCard = QueueCard> {
  table: DiningTable;
  card: T | null;
}

/**
 * Lưới bàn của mục Tại chỗ (ADR 0010): bàn đang dùng theo thứ tự chủ đặt, ghép đơn theo **tên** (`table_no` ↔ `tables.name`).
 * Một bàn có nhiều đơn ⇒ ô lấy đơn cũ nhất. Đơn Tại chỗ không khớp ô nào (không bàn, bàn đã đổi tên / ẩn, đơn thứ hai cùng bàn)
 * nằm ở `extra`, giữ thứ tự đưa vào, để vẫn mở được.
 */
export function tableCells<T extends QueueCard>(tables: readonly DiningTable[], cards: readonly T[]): { cells: TableCell<T>[]; extra: T[] } {
  const used = new Set<T>();
  const cells = sortCatalog(tables.filter((t) => t.active)).map((table): TableCell<T> => {
    const matches = cards.filter((c) => c.order.dine_type === 'dinein' && !used.has(c) && tableName(c.order) === table.name);
    const card = matches.reduce<T | null>((a, c) => (!a || byCreated(c.order, a.order) < 0 ? c : a), null);
    if (card) used.add(card);
    return { table, card };
  });
  return { cells, extra: cards.filter((c) => c.order.dine_type === 'dinein' && !used.has(c)) };
}

function tableName(o: Pick<Order, 'table_no'>): string | null {
  return o.table_no?.trim() || null;
}

/** Nhãn của thẻ đơn trên điện thoại / phiếu: "Bàn 3 · nhãn", "Bàn 3", "nhãn", hoặc tên loại đơn. */
export function orderTag(o: Pick<Order, 'table_no' | 'label' | 'dine_type'>): string {
  const table = o.dine_type === 'dinein' ? tableName(o) : null;
  const label = o.label?.trim() || null;
  if (table) return label ? `Bàn ${table} · ${label}` : `Bàn ${table}`;
  return label ?? DINE_LABELS[o.dine_type];
}
