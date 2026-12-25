import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerEditPayload, PaidOrderSnapshot } from '@/domain/ownerEdit';
import type { Combo, Customer, DeleteReason, DineType, Money, OrderItem, OrderStatus, PaymentMethod, Product, ShipMode, ToppingSnap, Topping } from '@/domain/types';

/** Đơn (mục 7, màn chủ số 3): lọc đơn (kể cả đã xóa), sửa đơn đã thanh toán. */

export class OrdersError extends Error {}

export interface OrderFilter {
  /** "YYYY-MM-DD" (giờ VN) hoặc null = mọi ngày. */
  date: string | null;
  /** Quầy (tablet_profiles.id) hoặc null = mọi quầy. */
  profileId: string | null;
  staffId: string | null;
  method: PaymentMethod | null;
  status: OrderStatus | null;
}

export interface OrderListRow {
  id: string;
  code: string;
  label: string | null;
  status: OrderStatus;
  dine_type: DineType;
  tablet_profile_id: string;
  tablet_name: string;
  total: Money;
  /** Thiếu khi server chưa áp migration ship hai kiểu ⇒ coi như 0 / quán ship. */
  ship_fee?: Money;
  ship_mode?: ShipMode;
  ship_payout?: Money;
  payment_method: PaymentMethod | null;
  owner_edited: boolean;
  created_at: string;
  served_at: string | null;
  paid_at: string | null;
  deleted_at: string | null;
  delete_reason: DeleteReason | null;
  at: string;
  opened_by: string;
  paid_by: string | null;
  customer_label: string | null;
  items: Array<{ name_snap: string; qty: number; toppings_snap: ToppingSnap[] }>;
}

export async function listOrders(client: SupabaseClient, f: OrderFilter): Promise<OrderListRow[]> {
  const { data, error } = await client.rpc('owner_orders', {
    p_date: f.date,
    p_profile: f.profileId,
    p_staff: f.staffId,
    p_method: f.method,
    p_status: f.status,
  });
  if (error) throw new OrdersError(`Không tải được đơn: ${error.message}`);
  return (data ?? []) as OrderListRow[];
}

// ---------------------------------------------------------------- sửa đơn đã thanh toán

export interface EditableOrder extends PaidOrderSnapshot {
  id: string;
  code: string;
  status: OrderStatus;
  /** Menu của quầy (ADR 0009): món chọn thêm khi sửa đơn. */
  menu_id: string;
  tablet_name: string;
  dine_type: DineType;
  /** Phí ship / phụ thu, đã nằm trong `total`. */
  ship_fee: Money;
  ship_mode: ShipMode;
  /** Tiền trả shipper ngoài (không nằm trong `total`). */
  ship_payout: Money;
  paid_shift_id: string | null;
  opened_shift_id: string;
  /** Các ca liên quan đã đóng ⇒ sẽ được tính lại đối soát. */
  closed_shift_ids: string[];
  /** Đơn nợ đã trả: lần thu đã trả đơn (khóa tiền / hình thức / khách). */
  debt_payment: { method: 'cash' | 'transfer'; at: string } | null;
}

export interface EditCatalog {
  products: Product[];
  toppings: Topping[];
  combos: Combo[];
  customers: Customer[];
  /** Dư nợ theo khách gốc (`customer_balances`): ô chọn khách nợ chưa gõ ⇒ hiện khách đang nợ. */
  balances: Map<string, Money>;
}

export async function loadEditableOrder(client: SupabaseClient, orderId: string): Promise<EditableOrder | null> {
  const { data, error } = await client
    .from('orders')
    .select(
      'id,code,status,total,payment_method,customer_id,dine_type,ship_fee,ship_mode,ship_payout,paid_shift_id,opened_shift_id,' +
        'tablet_profiles(name,menu_id),order_items(id,product_id,name_snap,unit_price_snap,qty,toppings_snap,sort,removed_at)',
    )
    .eq('id', orderId);
  if (error) throw new OrdersError(`Không tải được đơn: ${error.message}`);
  type Raw = {
    id: string;
    code: string;
    status: OrderStatus;
    total: Money;
    payment_method: PaymentMethod | null;
    customer_id: string | null;
    dine_type: DineType;
    ship_fee: Money | null;
    ship_mode: ShipMode | null;
    ship_payout: Money | null;
    paid_shift_id: string | null;
    opened_shift_id: string;
    tablet_profiles: { name: string; menu_id: string } | null;
    order_items: Array<OrderItem & { sort: number; removed_at: string | null }>;
  };
  const r = (data as unknown as Raw[] | null)?.[0];
  if (!r) return null;
  const shiftIds = [...new Set([r.opened_shift_id, r.paid_shift_id].filter((x): x is string => !!x))];
  const [{ data: shifts, error: sErr }, paidRes] = await Promise.all([
    client.from('shifts').select('id,status').in('id', shiftIds),
    r.payment_method === 'debt'
      ? client.from('debt_payment_orders').select('debt_payments(method,at)').eq('order_id', r.id)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (sErr) throw new OrdersError(`Không tải được ca: ${sErr.message}`);
  if (paidRes.error) throw new OrdersError(`Không tải được lần trả nợ: ${paidRes.error.message}`);
  const debtPayment = ((paidRes.data ?? []) as unknown as Array<{ debt_payments: { method: 'cash' | 'transfer'; at: string } | null }>)[0]?.debt_payments ?? null;
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    total: r.total,
    payment_method: r.payment_method ?? 'cash',
    customer_id: r.customer_id,
    dine_type: r.dine_type,
    ship_fee: r.ship_fee ?? 0,
    ship_mode: r.ship_mode ?? 'shop',
    ship_payout: r.ship_payout ?? 0,
    paid_shift_id: r.paid_shift_id,
    opened_shift_id: r.opened_shift_id,
    menu_id: r.tablet_profiles?.menu_id ?? '',
    tablet_name: r.tablet_profiles?.name ?? '',
    closed_shift_ids: ((shifts ?? []) as Array<{ id: string; status: string }>).filter((s) => s.status === 'closed').map((s) => s.id),
    debt_payment: debtPayment,
    debt_paid: !!debtPayment,
    items: r.order_items
      .filter((i) => !i.removed_at)
      .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
      .map(({ id, product_id, name_snap, unit_price_snap, qty, toppings_snap }) => ({ id, product_id, name_snap, unit_price_snap, qty, toppings_snap })),
  };
}

export async function loadEditCatalog(client: SupabaseClient, menuId: string): Promise<EditCatalog> {
  const [p, t, c, cu, b] = await Promise.all([
    client.from('products').select('id,menu_id,name,price,sort,active,boxes_takeaway,boxes_dinein,plates_dinein,cans,image_path').eq('menu_id', menuId),
    client.from('toppings').select('id,menu_id,name,price,extra_box_takeaway,sort,active').eq('menu_id', menuId),
    client.from('combos').select('id,menu_id,name,product_id,topping_ids,sort,active').eq('menu_id', menuId),
    client.from('customers').select('id,name,description,phone,address,merged_into_id,hidden_at'),
    client.rpc('customer_balances'),
  ]);
  for (const r of [p, t, c, cu, b]) if (r.error) throw new OrdersError(`Không tải được danh mục: ${r.error.message}`);
  return {
    products: (p.data ?? []) as Product[],
    toppings: (t.data ?? []) as Topping[],
    combos: (c.data ?? []) as Combo[],
    customers: (cu.data ?? []) as Customer[],
    balances: new Map(((b.data ?? []) as Array<{ customer_id: string; balance: number }>).map((r) => [r.customer_id, r.balance])),
  };
}

/** Gửi phần đã đổi; server ghi nhật ký trước / sau, tính lại ca đã đóng, báo Telegram. */
export async function saveOwnerEdit(client: SupabaseClient, orderId: string, payload: OwnerEditPayload): Promise<void> {
  const { error } = await client.rpc('owner_edit_order', {
    p_order: orderId,
    p_items: payload.p_items,
    p_payment_method: payload.p_payment_method,
    p_customer_id: payload.p_customer_id,
    p_ship_mode: payload.p_ship_mode,
    p_ship_fee: payload.p_ship_fee,
    p_ship_payout: payload.p_ship_payout,
    p_new_customer: payload.p_new_customer,
  });
  if (error) throw new OrdersError(`Không lưu được: ${error.message}`);
}

/** Chủ xóa đơn (mọi trạng thái trừ đã xóa). Đơn của ca đã đóng ⇒ server tính lại đối soát; Telegram được báo. */
export async function deleteOrderAsOwner(client: SupabaseClient, orderId: string, reason: DeleteReason): Promise<void> {
  const { error } = await client.rpc('owner_delete_order', { p_order: orderId, p_reason: reason });
  if (error) throw new OrdersError(`Không xóa được đơn: ${error.message}`);
}
