// Giỏ hàng của màn tạo / sửa đơn trên tablet: thêm combo / món + topping, đổi số lượng.
// Hàm thuần, không đụng IndexedDB: màn đơn giữ bản nháp, chỉ ghi xuống khi bấm Lưu / Đã ra món / Thanh toán.
import { normalizeOrderWrite, orderAddress, shipFields, MAX_LEN } from './orderWrite';
import type { RejectReason, ShipFields } from './orderWrite';
import { assertQty, buildComboItem, buildItem, orderTotal } from './pricing';
import type { Combo, Customer, DineType, Money, OrderItem, Product, ShipDefaults, ShipMode, TabletProfile, Topping } from './types';

/** Khách của đơn ship: có trong danh sách khách, hoặc khách mới (server tạo cùng lúc lưu đơn). */
export interface DraftCustomer {
  id: string;
  name: string;
  description: string | null;
  phone: string | null;
  address: string | null;
  is_new: boolean;
}

export interface CartDraft {
  dine_type: DineType;
  /** Nhân viên đã tự bấm Tại chỗ / Mang về ⇒ chủ đổi loại đơn mặc định của quầy không ghi đè lựa chọn đó. */
  dine_type_touched: boolean;
  label: string;
  /** Tên bàn (`orders.table_no`, ADR 0010): chỉ gửi đi khi đơn Tại chỗ. Thiếu = chưa có bàn. */
  table_no?: string | null;
  /** Địa chỉ giao: chỉ dùng (và bắt buộc) khi đơn ship. */
  address: string;
  /** Khách đơn ship (tùy chọn): chọn khách ⇒ điền sẵn địa chỉ giao gần nhất của khách. */
  customer: DraftCustomer | null;
  /** Phí ship đang chọn (0 = không phí): chỉ tính khi đơn ship. Shipper ngoài: UI gọi là "Phụ thu". */
  ship_fee: Money;
  /** Kiểu ship: chỉ tính khi đơn ship. */
  ship_mode: ShipMode;
  /** Tiền trả shipper ngoài (0 = chưa chọn): chỉ tính khi đơn ship + shipper ngoài; không nằm trong tổng. */
  ship_payout: Money;
  /** Nhân viên đã tự bấm kiểu / phí / trả shipper ⇒ mặc định theo ca đến muộn không ghi đè. */
  ship_touched?: boolean;
  items: OrderItem[];
}

export class CartError extends Error {}

/**
 * Đơn mới. `ship` = mặc định theo ca (đơn ship gần nhất của ca); chưa có ⇒ Quán ship, chưa chọn phí.
 * `table` = bấm ô bàn trống ⇒ đơn Tại chỗ gán sẵn bàn đó (không theo loại đơn mặc định của quầy nữa).
 * Không thì quầy mặc định Tại chỗ ⇒ gán `freeTable` (bàn trống đầu tiên, `tables.firstFreeTable`).
 */
export function newDraft(
  profile: Pick<TabletProfile, 'default_dine_type'>,
  ship: ShipDefaults | null = null,
  table: string | null = null,
  freeTable: string | null = null,
): CartDraft {
  const dine_type = table ? 'dinein' : profile.default_dine_type;
  return withShipDefaults(
    {
      dine_type,
      dine_type_touched: !!table,
      label: '',
      table_no: table ?? (dine_type === 'dinein' ? freeTable : null),
      address: '',
      customer: null,
      ship_fee: 0,
      ship_mode: 'shop',
      ship_payout: 0,
      items: [],
    },
    ship,
  );
}

/** Áp mặc định theo ca (đến sau khi đã dựng bản nháp) — trừ khi nhân viên đã tự chọn kiểu / phí / trả shipper. */
export function withShipDefaults(draft: CartDraft, ship: ShipDefaults | null): CartDraft {
  if (!ship || draft.ship_touched) return draft;
  const external = ship.ship_mode === 'external';
  return { ...draft, ship_mode: ship.ship_mode, ship_fee: ship.ship_fee, ship_payout: external ? ship.ship_payout : 0 };
}

/** Hai dòng giống hệt nhau (cùng món, cùng topping, cùng giá chụp) ⇒ gộp thành một dòng tăng số lượng. */
function sameLine(a: OrderItem, b: OrderItem): boolean {
  if (a.product_id !== b.product_id || a.unit_price_snap !== b.unit_price_snap) return false;
  if (a.toppings_snap.length !== b.toppings_snap.length) return false;
  const key = (it: OrderItem) =>
    it.toppings_snap
      .map((t) => `${t.id}:${t.price}`)
      .sort()
      .join(',');
  return key(a) === key(b);
}

/** Thêm một dòng (giá chụp lúc thêm). Trùng dòng đã có ⇒ cộng số lượng vào dòng đó. */
export function addLine(items: readonly OrderItem[], line: OrderItem): OrderItem[] {
  const i = items.findIndex((it) => sameLine(it, line));
  if (i < 0) return [...items, line];
  return items.map((it, j) => (j === i ? { ...it, qty: it.qty + line.qty } : it));
}

export function addProduct(
  items: readonly OrderItem[],
  newId: string,
  product: Product,
  toppings: Topping[],
  menuId: string,
  /** Số phần (bảng topping cho chọn trước khi thêm). Trùng dòng đã có ⇒ cộng vào dòng đó. */
  qty = 1,
): OrderItem[] {
  if (product.menu_id !== menuId) throw new CartError(`Món "${product.name}" không thuộc menu của quầy`);
  return addLine(items, buildItem(newId, product, toppings, qty));
}

export function addCombo(
  items: readonly OrderItem[],
  newId: string,
  combo: Combo,
  products: Product[],
  toppings: Topping[],
  menuId: string,
): OrderItem[] {
  if (combo.menu_id !== menuId) throw new CartError(`Combo "${combo.name}" không thuộc menu của quầy`);
  return addLine(items, buildComboItem(newId, combo, products, toppings, 1));
}

/**
 * Khách đổi món: thay dòng `lineId` bằng `line`, giữ số lượng và vị trí của dòng cũ.
 * Món mới trùng một dòng khác đã có ⇒ gộp vào dòng đó. Trùng chính dòng cũ ⇒ không đổi gì.
 */
export function replaceLine(items: readonly OrderItem[], lineId: string, line: OrderItem): OrderItem[] {
  const old = items.find((it) => it.id === lineId);
  if (!old) throw new CartError('Không có dòng này trong đơn');
  if (sameLine(old, line)) return [...items];
  const next = { ...line, qty: old.qty };
  if (items.some((it) => it.id !== lineId && sameLine(it, next))) {
    return addLine(
      items.filter((it) => it.id !== lineId),
      next,
    );
  }
  return items.map((it) => (it.id === lineId ? next : it));
}

export function replaceWithProduct(
  items: readonly OrderItem[],
  lineId: string,
  newId: string,
  product: Product,
  toppings: Topping[],
  menuId: string,
): OrderItem[] {
  if (product.menu_id !== menuId) throw new CartError(`Món "${product.name}" không thuộc menu của quầy`);
  return replaceLine(items, lineId, buildItem(newId, product, toppings, 1));
}

export function replaceWithCombo(
  items: readonly OrderItem[],
  lineId: string,
  newId: string,
  combo: Combo,
  products: Product[],
  toppings: Topping[],
  menuId: string,
): OrderItem[] {
  if (combo.menu_id !== menuId) throw new CartError(`Combo "${combo.name}" không thuộc menu của quầy`);
  return replaceLine(items, lineId, buildComboItem(newId, combo, products, toppings, 1));
}

/** Đổi số lượng một dòng; về 0 ⇒ bỏ dòng. Số âm / không nguyên bị từ chối. */
export function setLineQty(items: readonly OrderItem[], lineId: string, qty: number): OrderItem[] {
  if (qty === 0) return items.filter((it) => it.id !== lineId);
  assertQty(qty);
  if (!items.some((it) => it.id === lineId)) throw new CartError('Không có dòng này trong đơn');
  return items.map((it) => (it.id === lineId ? { ...it, qty } : it));
}

export function stepLineQty(items: readonly OrderItem[], lineId: string, delta: 1 | -1): OrderItem[] {
  const line = items.find((it) => it.id === lineId);
  if (!line) throw new CartError('Không có dòng này trong đơn');
  return setLineQty(items, lineId, line.qty + delta);
}

/** Dòng cuối cùng trong giỏ của món `productId` (cả dòng từ combo có món đó): nút −/+ trên thẻ món tác động vào dòng này. */
export function lastLineOf(items: readonly OrderItem[], productId: string): OrderItem | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].product_id === productId) return items[i];
  return undefined;
}

/** −/+ trên thẻ món: đổi số lượng dòng cuối cùng của món đó (+ = thêm một phần giống hệt, − về 0 ⇒ bỏ dòng). */
export function stepProductQty(items: readonly OrderItem[], productId: string, delta: 1 | -1): OrderItem[] {
  const line = lastLineOf(items, productId);
  if (!line) throw new CartError('Món này chưa có trong đơn');
  return stepLineQty(items, line.id, delta);
}

/** Tổng đơn = tiền món + phí ship (chỉ đơn ship). */
export function draftTotal(draft: Pick<CartDraft, 'items'> & Partial<Pick<CartDraft, 'dine_type' | 'ship_fee'>>): Money {
  return orderTotal(draft.items) + draftShip(draft).ship_fee;
}

/** Kiểu / phí / tiền trả shipper sẽ gửi đi (luật ở `orderWrite.shipFields`). */
export function draftShip(draft: Partial<Pick<CartDraft, 'dine_type' | 'ship_mode' | 'ship_fee' | 'ship_payout'>>): ShipFields {
  return shipFields({ ...draft, dine_type: draft.dine_type ?? 'dinein' });
}

/** Bấm một mức phí ship / phụ thu; bấm lại mức đang chọn ⇒ bỏ phí. */
export function toggleShipFee(draft: CartDraft, fee: Money): CartDraft {
  return { ...draft, ship_fee: draft.ship_fee === fee ? 0 : fee, ship_touched: true };
}

/** Công tắc Quán ship / Shipper ngoài. Về Quán ship ⇒ bỏ tiền trả shipper (phí giữ nguyên). */
export function setShipMode(draft: CartDraft, ship_mode: ShipMode): CartDraft {
  return { ...draft, ship_mode, ship_payout: ship_mode === 'external' ? draft.ship_payout : 0, ship_touched: true };
}

/** Chọn mức trả shipper; bấm lại mức đang chọn KHÔNG bỏ (bắt buộc chọn). */
export function toggleShipPayout(draft: CartDraft, payout: Money): CartDraft {
  return { ...draft, ship_payout: payout, ship_touched: true };
}

/**
 * Chủ đổi loại đơn mặc định của quầy (danh mục mới đồng bộ về): đơn mới chưa có món, nhân viên chưa tự bấm
 * Tại chỗ / Mang về ⇒ theo mặc định mới (thành Tại chỗ ⇒ gán `freeTable`; rời Tại chỗ ⇒ bỏ bàn). Không thì giữ nguyên.
 */
export function withDefaultDineType(draft: CartDraft, profile: Pick<TabletProfile, 'default_dine_type'>, freeTable: string | null = null): CartDraft {
  if (draft.dine_type_touched || draft.items.length > 0 || draft.dine_type === profile.default_dine_type) return draft;
  const dine_type = profile.default_dine_type;
  return { ...draft, dine_type, table_no: tableFor(draft, dine_type, freeTable) };
}

/** Bàn sau khi đổi loại đơn: vẫn Tại chỗ ⇒ giữ bàn đang có (thiếu thì lấy `freeTable`); thành Tại chỗ ⇒ `freeTable`; rời Tại chỗ ⇒ bỏ bàn. */
function tableFor(draft: CartDraft, dine_type: DineType, freeTable: string | null): string | null {
  if (dine_type !== 'dinein') return null;
  return (draft.dine_type === 'dinein' ? draft.table_no?.trim() : null) || freeTable;
}

/** Chọn bàn trong bảng chọn bàn (bàn đang có đơn vẫn chọn được). Chỉ có nghĩa khi đơn Tại chỗ. */
export function setTable(draft: CartDraft, name: string): CartDraft {
  return { ...draft, table_no: name };
}

/**
 * Rời đơn ship ⇒ bỏ phí ship, kiểu ship về Quán ship, bỏ tiền trả shipper
 * (địa chỉ / khách vẫn giữ trên màn, chỉ không gửi đi).
 * Thành Tại chỗ ⇒ gán `freeTable` (bàn trống đầu tiên); đổi sang Mang về / Ship ⇒ bỏ bàn.
 */
export function setDineType(draft: CartDraft, dine_type: DineType, freeTable: string | null = null): CartDraft {
  const table_no = tableFor(draft, dine_type, freeTable);
  if (dine_type === 'delivery') return { ...draft, dine_type, dine_type_touched: true, table_no };
  return { ...draft, dine_type, dine_type_touched: true, table_no, ship_fee: 0, ship_mode: 'shop', ship_payout: 0 };
}

export function toDraftCustomer(c: Customer, is_new = false): DraftCustomer {
  return { id: c.id, name: c.name, description: c.description, phone: c.phone, address: c.address, is_new };
}

/**
 * Chọn khách cho đơn ship. Khách có địa chỉ ⇒ điền vào ô địa chỉ khi ô còn trống
 * hoặc đang là địa chỉ điền sẵn của khách chọn trước (không ghi đè địa chỉ nhân viên tự gõ).
 */
export function setCustomer(draft: CartDraft, customer: DraftCustomer | null): CartDraft {
  const typed = draft.address.trim();
  const autoFilled = !typed || (!!draft.customer?.address && typed === draft.customer.address.trim());
  const address = customer?.address && autoFilled ? customer.address : draft.address;
  return { ...draft, customer, address };
}

/**
 * Lý do bản nháp chưa lưu / ra món / thanh toán được (cùng luật và thứ tự server, `orderWrite.ts`), hoặc null.
 * Shipper ngoài chưa chọn tiền trả ⇒ `bad_ship_payout`; chưa có món ⇒ `empty_items`.
 */
export function draftProblem(draft: CartDraft): RejectReason | null {
  const r = normalizeOrderWrite(draft);
  return r.ok ? null : r.reason;
}

/** "2× Xôi gà (Trứng, Chả)" — tóm tắt dòng trên thẻ hàng đợi / giỏ hàng. */
export function lineSummary(it: Pick<OrderItem, 'qty' | 'name_snap' | 'toppings_snap'>): string {
  const tops = it.toppings_snap.length ? ` (${it.toppings_snap.map((t) => t.name).join(', ')})` : '';
  return `${it.qty}× ${it.name_snap}${tops}`;
}

export function itemsSummary(items: ReadonlyArray<Pick<OrderItem, 'qty' | 'name_snap' | 'toppings_snap'>>): string {
  return items.map(lineSummary).join(' · ');
}

/** Bàn gửi đi: chỉ đơn Tại chỗ, bỏ khoảng trắng, rỗng ⇒ null. */
export function draftTable(draft: Pick<CartDraft, 'dine_type' | 'table_no'>): string | null {
  return draft.dine_type === 'dinein' ? draft.table_no?.trim().slice(0, MAX_LEN.table_no) || null : null;
}

/** Bản nháp khác với đơn đã lưu ⇒ cần ghi `update_order`. */
export function draftChanged(
  draft: Pick<CartDraft, 'dine_type' | 'label' | 'address' | 'items'> &
    Partial<Pick<CartDraft, 'customer' | 'ship_fee' | 'ship_mode' | 'ship_payout' | 'table_no'>>,
  saved: {
    dine_type: DineType;
    label: string | null;
    table_no?: string | null;
    address: string | null;
    customer_id?: string | null;
    ship_fee?: Money;
    ship_mode?: ShipMode;
    ship_payout?: Money;
    items: readonly OrderItem[];
  },
): boolean {
  if (draft.dine_type !== saved.dine_type) return true;
  if (orderAddress(draft.dine_type, draft.address) !== (saved.address ?? null)) return true;
  const ship = draftShip(draft);
  if (ship.ship_fee !== (saved.ship_fee ?? 0)) return true;
  if (ship.ship_mode !== (saved.ship_mode ?? 'shop')) return true;
  if (ship.ship_payout !== (saved.ship_payout ?? 0)) return true;
  if ((draft.dine_type === 'delivery' ? draft.customer?.id ?? null : null) !== (saved.customer_id ?? null)) return true;
  if ((draft.label.trim().slice(0, MAX_LEN.label) || null) !== (saved.label ?? null)) return true;
  if (draft.table_no !== undefined && draftTable(draft) !== (saved.table_no ?? null)) return true;
  if (draft.items.length !== saved.items.length) return true;
  return draft.items.some((it, i) => {
    const s = saved.items[i];
    return s.id !== it.id || s.qty !== it.qty || !sameLine(s, it);
  });
}
