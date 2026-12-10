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
