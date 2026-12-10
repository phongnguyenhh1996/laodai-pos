// Bàn trong giỏ (ADR 0010): bảng chọn bàn, tự gán bàn trống đầu tiên, luật "Tại chỗ phải có bàn" (chỉ kiểm ở giỏ).
import { sortCatalog } from './catalog';
import type { DiningTable, Order } from './types';

/** Ô trong bảng chọn bàn: trống, hoặc đang có đơn (chờ ra món / chờ thanh toán). */
export type TableState = 'empty' | 'serve' | 'pay';

export interface TableChoice {
  name: string;
  state: TableState;
}

/**
 * Bảng chọn bàn: bàn đang dùng theo thứ tự chủ đặt, kèm trạng thái theo đơn đang mở **mà máy này thấy** (ghép theo tên).
 * `selfId` = đơn đang sửa: không tính là "có đơn" ở bàn của chính nó. Một bàn có nhiều đơn ⇒ theo đơn cũ nhất (như ô bàn ở cột đơn).
 */
export function tableChoices(
  tables: readonly DiningTable[],
  orders: ReadonlyArray<Pick<Order, 'id' | 'dine_type' | 'table_no' | 'status' | 'created_at'>>,
  selfId: string | null = null,
): TableChoice[] {
  const busy = new Map<string, { state: TableState; at: string }>();
  for (const o of orders) {
    if (o.id === selfId || o.dine_type !== 'dinein' || (o.status !== 'open' && o.status !== 'served')) continue;
    const name = o.table_no?.trim();
    if (!name) continue;
    const cur = busy.get(name);
    if (!cur || o.created_at < cur.at) busy.set(name, { state: o.status === 'open' ? 'serve' : 'pay', at: o.created_at });
  }
  return sortCatalog(tables.filter((t) => t.active)).map((t) => ({ name: t.name, state: busy.get(t.name)?.state ?? 'empty' }));
}

/** Bàn trống đầu tiên theo thứ tự chủ đặt; hết bàn trống ⇒ null (giỏ hiện nút "Chọn bàn" đỏ). */
export function firstFreeTable(choices: readonly TableChoice[]): string | null {
  return choices.find((c) => c.state === 'empty')?.name ?? null;
}

/** Đơn Tại chỗ chưa có bàn ⇒ chặn Tạo đơn / Thanh toán. Hợp đồng ghi đơn và `sync_push` không kiểm luật này. */
export function missingTable(draft: { dine_type: string; table_no?: string | null }): boolean {
  return draft.dine_type === 'dinein' && !draft.table_no?.trim();
}

// ---------------------------------------------------------------- màn chủ: card Bàn ở Sửa quầy

/** Như `orders.table_no` (sync_push cắt 10 ký tự) và check của bảng `tables`. */
export const TABLE_NAME_MAX = 10;

/** Tên bàn đã gọn: bỏ khoảng trắng đầu / cuối, gộp khoảng trắng giữa. */
export function cleanTableName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

const sameTableName = (a: string, b: string) => a.toLocaleLowerCase('vi') === b.toLocaleLowerCase('vi');

/**
 * Lỗi của tên bàn (đã gọn) khi thêm / đổi tên / hiện lại bàn `selfId` (null = bàn mới), hoặc null nếu hợp lệ.
 * Tên không trùng với bàn **đang dùng** khác của quầy (bàn đã ẩn không giữ tên), như unique index trong DB.
 */
export function tableNameProblem(name: string, tables: readonly DiningTable[], selfId: string | null): string | null {
  if (!name) return 'Nhập tên bàn';
  if (name.length > TABLE_NAME_MAX) return `Tên bàn tối đa ${TABLE_NAME_MAX} ký tự`;
  const dup = tables.find((t) => t.active && t.id !== selfId && sameTableName(t.name, name));
  return dup ? `Đã có bàn “${dup.name}”` : null;
}

/** "Thêm nhanh n bàn": tên nối tiếp số lớn nhất trong các bàn đang dùng (không có bàn tên số ⇒ từ 1). */
export function nextTableNames(tables: readonly DiningTable[], n: number): string[] {
  const max = tables.filter((t) => t.active && /^\d+$/.test(t.name)).reduce((m, t) => Math.max(m, Number(t.name)), 0);
  return Array.from({ length: Math.max(0, n) }, (_, i) => String(max + 1 + i));
}

/** Thứ tự cho bàn thêm mới: sau mọi bàn của quầy (kể cả đã ẩn). */
export function nextTableSort(tables: readonly DiningTable[]): number {
  return tables.reduce((m, t) => Math.max(m, t.sort), 0) + 1;
}

/** Ẩn được bàn `id` khi quầy còn bàn đang dùng khác (DB cũng chặn: "Quầy cần ít nhất 1 bàn"). */
export function canHideTable(tables: readonly DiningTable[], id: string): boolean {
  return tables.some((t) => t.active && t.id !== id);
}
