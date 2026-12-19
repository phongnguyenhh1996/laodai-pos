import type { SupabaseClient } from '@supabase/supabase-js';
import { debtItemsText } from '@/domain/debt';
import type { Customer, DineType, Money, ToppingSnap } from '@/domain/types';

/** Sổ nợ (mục 7, màn chủ số 5): khách, dư nợ, lịch sử; chuyển khoản nợ sang khách khác; ghi thu nợ. */

export class DebtsError extends Error {}

export interface DebtRow {
  customer: Customer;
  balance: Money;
}

export interface DebtOrderRow {
  id: string;
  code: string;
  total: Money;
  paid_at: string;
  tablet_name: string;
  staff_name: string;
  /** "2 Xôi gà (trứng), 1 Trà đá". */
  items: string;
}

export interface DebtPaymentRow {
  id: string;
  amount: Money;
  method: 'cash' | 'transfer';
  at: string;
  /** Nhân viên thu trên tablet, hoặc "Chủ" khi chủ ghi thu. */
  by: string;
}

export interface CustomerDebt {
  customer: Customer;
  balance: Money;
  orders: DebtOrderRow[];
  payments: DebtPaymentRow[];
}

const CUSTOMER_COLUMNS = 'id,name,description,phone,address,merged_into_id,hidden_at';

function fail(what: string, error: { message: string }): never {
  throw new DebtsError(`Không tải được ${what}: ${error.message}`);
}

async function balances(client: SupabaseClient): Promise<Map<string, Money>> {
  const { data, error } = await client.rpc('customer_balances');
  if (error) fail('dư nợ', error);
  return new Map(((data ?? []) as Array<{ customer_id: string; balance: number }>).map((r) => [r.customer_id, r.balance]));
}

/** Khách gốc (chưa bị gộp), đang nợ nhiều nhất ở trên. */
export async function listDebts(client: SupabaseClient): Promise<DebtRow[]> {
  const [{ data, error }, bal] = await Promise.all([client.from('customers').select(CUSTOMER_COLUMNS).is('merged_into_id', null), balances(client)]);
  if (error) fail('khách', error);
  return ((data ?? []) as Customer[])
    .map((customer) => ({ customer, balance: bal.get(customer.id) ?? 0 }))
    .sort((a, b) => b.balance - a.balance || a.customer.name.localeCompare(b.customer.name, 'vi'));
}

export interface DebtSummary {
  /** Tổng các đơn ghi nợ hôm nay (ngày kinh doanh, giờ VN). */
  todayDebt: Money;
  /** Tổng thu nợ hôm nay (nhân viên + chủ). */
  todayPaid: Money;
  /** Lần trả nợ gần nhất của từng khách. */
  lastPaidAt: Map<string, string>;
}

/** Số liệu thẻ "Tổng dư nợ" (Figma R26/T27): ghi nợ / thu nợ hôm nay, ngày trả gần nhất. */
export async function loadDebtSummary(client: SupabaseClient, today: string): Promise<DebtSummary> {
  const from = new Date(`${today}T00:00:00+07:00`).toISOString();
  const [oRes, pRes] = await Promise.all([
    client.from('orders').select('total').eq('status', 'paid').eq('payment_method', 'debt').gte('paid_at', from),
    client.from('debt_payments').select('customer_id,amount,at').order('at', { ascending: false }),
  ]);
  if (oRes.error) fail('đơn ghi nợ', oRes.error);
  if (pRes.error) fail('lịch sử trả nợ', pRes.error);
  const lastPaidAt = new Map<string, string>();
  let todayPaid = 0;
  for (const p of (pRes.data ?? []) as Array<{ customer_id: string; amount: number; at: string }>) {
    if (!lastPaidAt.has(p.customer_id)) lastPaidAt.set(p.customer_id, p.at);
    if (Date.parse(p.at) >= Date.parse(from)) todayPaid += p.amount;
  }
  return {
    todayDebt: ((oRes.data ?? []) as Array<{ total: number }>).reduce((s, o) => s + o.total, 0),
    todayPaid,
    lastPaidAt,
  };
}

type RawItem = { name_snap: string; qty: number; toppings_snap: ToppingSnap[]; sort: number; removed_at: string | null };
const itemsText = (items: RawItem[] | null) =>
  debtItemsText(
    (items ?? [])
      .filter((i) => !i.removed_at)
      .sort((a, b) => a.sort - b.sort)
      .map((i) => ({ name: i.name_snap, qty: i.qty, toppings: (i.toppings_snap ?? []).map((t) => t.name) })),
  );
type RawOrder = { id: string; code: string; total: number; paid_at: string; order_items: RawItem[]; tablet_profiles: { name: string } | null; shift: { staff: { name: string } | null } | null };
type RawPayment = { id: string; amount: number; method: 'cash' | 'transfer'; at: string; shifts: { staff: { name: string } | null } | null };

export async function loadCustomerDebt(client: SupabaseClient, customerId: string): Promise<CustomerDebt | null> {
  const [cRes, oRes, pRes, bal] = await Promise.all([
    client.from('customers').select(CUSTOMER_COLUMNS).eq('id', customerId),
    client
      .from('orders')
      .select('id,code,total,paid_at,order_items(name_snap,qty,toppings_snap,sort,removed_at),tablet_profiles(name),shift:shifts!orders_paid_shift_id_fkey(staff(name))')
      .eq('customer_id', customerId)
      .eq('status', 'paid')
      .eq('payment_method', 'debt')
      .order('paid_at'),
    client.from('debt_payments').select('id,amount,method,at,shifts(staff(name))').eq('customer_id', customerId).order('at'),
    balances(client),
  ]);
  if (cRes.error) fail('khách', cRes.error);
  const customer = (cRes.data as Customer[] | null)?.[0];
  if (!customer) return null;
  if (oRes.error) fail('đơn ghi nợ', oRes.error);
  if (pRes.error) fail('lịch sử trả nợ', pRes.error);
  return {
    customer,
    balance: bal.get(customer.id) ?? 0,
    orders: ((oRes.data ?? []) as unknown as RawOrder[]).map((o) => ({
      id: o.id,
      code: o.code,
      total: o.total,
      paid_at: o.paid_at,
      tablet_name: o.tablet_profiles?.name ?? '',
      staff_name: o.shift?.staff?.name ?? '',
      items: itemsText(o.order_items),
    })),
    payments: ((pRes.data ?? []) as unknown as RawPayment[]).map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      at: p.at,
      by: p.shifts?.staff?.name ?? 'Chủ',
    })),
  };
}

/** Chuyển các khoản nợ (đơn ghi nợ) sang khách khác. Tổng nợ toàn hệ thống không đổi; có nhật ký trước/sau. */
export async function transferDebt(client: SupabaseClient, orderIds: string[], toCustomerId: string): Promise<void> {
  if (orderIds.length === 0) throw new DebtsError('Chọn ít nhất một khoản nợ');
  const { error } = await client.rpc('owner_transfer_debt', { p_order_ids: orderIds, p_to: toCustomerId });
  if (error) throw new DebtsError(`Không chuyển được: ${error.message}`);
}

/** Chủ ghi thu nợ (không thuộc ca nào: không tính vào két ca). */
export async function recordOwnerDebtPayment(client: SupabaseClient, customerId: string, amount: Money, method: 'cash' | 'transfer'): Promise<void> {
  const { error } = await client.rpc('owner_record_debt_payment', { p_customer: customerId, p_amount: amount, p_method: method });
  if (error) throw new DebtsError(`Không ghi được: ${error.message}`);
}

/** Chủ sửa khách (tên bắt buộc; ô trống ⇒ xóa). Server cắt khoảng trắng, giới hạn độ dài, ghi nhật ký trước / sau. */
export async function updateCustomer(client: SupabaseClient, customerId: string, f: { name: string; description: string; phone: string; address: string }): Promise<void> {
  const { error } = await client.rpc('owner_update_customer', {
    p_customer: customerId,
    p_name: f.name,
    p_description: f.description,
    p_phone: f.phone,
    p_address: f.address,
  });
  if (error) throw new DebtsError(`Không lưu được: ${error.message}`);
}

/** Ẩn / hiện lại khách. Server từ chối ẩn khi dư nợ khác 0. */
export async function setCustomerHidden(client: SupabaseClient, customerId: string, hidden: boolean): Promise<void> {
  const { error } = await client.rpc('owner_set_customer_hidden', { p_customer: customerId, p_hidden: hidden });
  if (error) throw new DebtsError(`${hidden ? 'Không ẩn được' : 'Không hiện lại được'}: ${error.message}`);
}

export interface CustomerStats {
  orders: number;
  /** Gồm phí ship. */
  total: Money;
  lastPaidAt: string | null;
}

/** Thẻ "Đơn đã mua": số đơn, tổng tiền, lần mua gần nhất (đơn đã thu), tính ở server. */
export async function loadCustomerStats(client: SupabaseClient, customerId: string): Promise<CustomerStats> {
  const { data, error } = await client.rpc('owner_customer_stats', { p_customer: customerId });
  if (error) fail('đơn đã mua', error);
  const s = data as { orders: number; total: number; last_paid_at: string | null };
  return { orders: s.orders, total: s.total, lastPaidAt: s.last_paid_at };
}

export interface BoughtOrder {
  id: string;
  code: string;
  total: Money;
  paid_at: string;
  dine_type: DineType;
  debt: boolean;
  items: string;
}

/** Số đơn mỗi lần tải ở thẻ "Đơn đã mua". */
export const BOUGHT_PAGE = 20;

type RawBought = { id: string; code: string; total: number; paid_at: string; dine_type: DineType; payment_method: string | null; order_items: RawItem[] };

/** Đơn đã thu của khách, mới nhất trước, từ vị trí `offset`. */
export async function loadBoughtOrders(client: SupabaseClient, customerId: string, offset = 0): Promise<BoughtOrder[]> {
  const { data, error } = await client
    .from('orders')
    .select('id,code,total,paid_at,dine_type,payment_method,order_items(name_snap,qty,toppings_snap,sort,removed_at)')
    .eq('customer_id', customerId)
    .eq('status', 'paid')
    .order('paid_at', { ascending: false })
    .order('id')
    .range(offset, offset + BOUGHT_PAGE - 1);
  if (error) fail('đơn đã mua', error);
  return ((data ?? []) as unknown as RawBought[]).map((o) => ({
    id: o.id,
    code: o.code,
    total: o.total,
    paid_at: o.paid_at,
    dine_type: o.dine_type,
    debt: o.payment_method === 'debt',
    items: itemsText(o.order_items),
  }));
}
