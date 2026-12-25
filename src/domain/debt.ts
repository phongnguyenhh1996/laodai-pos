import { shortDate } from './report';
import { foldVietnamese } from './text';
import { TZ, businessDate } from './time';
import type { Customer, Money } from './types';

export interface DebtOrder {
  id: string;
  status: string;
  payment_method: string | null;
  customer_id: string | null;
  total: Money;
}

export interface DebtPaymentLite {
  customer_id: string;
  amount: Money;
}

/** Khách gốc sau khi gộp (đi theo merged_into_id, chống vòng lặp). */
export function rootCustomerId(customers: Customer[], id: string): string {
  const byId = new Map(customers.map((c) => [c.id, c]));
  const seen = new Set<string>();
  let cur = id;
  for (;;) {
    const c = byId.get(cur);
    if (!c || !c.merged_into_id || seen.has(cur)) return cur;
    seen.add(cur);
    cur = c.merged_into_id;
  }
}

/** Dư nợ theo khách gốc = Σ đơn ghi nợ (đã thanh toán) − Σ tiền đã trả. */
export function debtBalances(
  customers: Customer[],
  orders: DebtOrder[],
  payments: DebtPaymentLite[],
): Map<string, Money> {
  const out = new Map<string, Money>();
  for (const c of customers) if (!c.merged_into_id) out.set(c.id, 0);
  const add = (cid: string, v: Money) => {
    const root = rootCustomerId(customers, cid);
    out.set(root, (out.get(root) ?? 0) + v);
  };
  for (const o of orders) {
    if (o.status === 'paid' && o.payment_method === 'debt' && o.customer_id) add(o.customer_id, o.total);
  }
  for (const p of payments) add(p.customer_id, -p.amount);
  return out;
}

export function customerBalance(
  customers: Customer[],
  orders: DebtOrder[],
  payments: DebtPaymentLite[],
  customerId: string,
): Money {
  return debtBalances(customers, orders, payments).get(rootCustomerId(customers, customerId)) ?? 0;
}

export function totalDebt(balances: Map<string, Money>): Money {
  let s = 0;
  for (const v of balances.values()) s += v;
  return s;
}

/** Chuyển một (hoặc nhiều) khoản nợ (đơn ghi nợ) sang khách khác. */
export function transferDebt<T extends DebtOrder>(orders: T[], orderIds: string[], toCustomerId: string): T[] {
  const ids = new Set(orderIds);
  for (const id of ids) {
    const o = orders.find((x) => x.id === id);
    if (!o || o.status !== 'paid' || o.payment_method !== 'debt') {
      throw new Error(`Đơn ${id} không phải khoản nợ`);
    }
  }
  return orders.map((o) => (ids.has(o.id) ? { ...o, customer_id: toCustomerId } : o));
}

export function customerLabel(c: Pick<Customer, 'name' | 'description'>): string {
  return c.description ? `${c.name} (${c.description})` : c.name;
}

/** Gợi ý ở các chỗ chọn khách: như `searchCustomers` nhưng bỏ khách ẩn. */
export function suggestCustomers(customers: Customer[], query: string, limit = 8): Customer[] {
  return searchCustomers(customers.filter((c) => !c.hidden_at), query, limit);
}

/**
 * Tìm khách, kể cả khách ẩn (Sổ nợ của chủ): không phân biệt dấu, khớp tên, mô tả hoặc SĐT, bỏ khách đã bị gộp.
 * Khớp đầu tên xếp trước, sau đó theo tên.
 */
export function searchCustomers(customers: Customer[], query: string, limit = customers.length): Customer[] {
  const q = foldVietnamese(query);
  if (!q) return [];
  const scored: Array<{ c: Customer; score: number }> = [];
  for (const c of customers) {
    if (c.merged_into_id) continue;
    const name = foldVietnamese(c.name);
    const desc = foldVietnamese(c.description ?? '');
    const phone = digits(c.phone);
    let score = -1;
    if (name.startsWith(q)) score = 0;
    else if (name.split(' ').some((w) => w.startsWith(q))) score = 1;
    else if (name.includes(q)) score = 2;
    else if (desc.includes(q)) score = 3;
    else if (phone && /^\d+$/.test(q) && phone.includes(q)) score = 4;
    if (score >= 0) scored.push({ c, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.c.name.localeCompare(b.c.name, 'vi'))
    .slice(0, limit)
    .map((x) => x.c);
}

/** Bộ lọc của danh sách Sổ nợ. */
export type DebtFilter = 'all' | 'owing' | 'hidden';

/**
 * Lọc danh sách Sổ nợ theo nút lọc và ô tìm, giữ thứ tự. "Tất cả" không gồm khách ẩn.
 * Có `day` (kết quả `debtDay`) ⇒ chỉ còn khách có đơn ghi nợ trong ngày đó.
 */
export function filterDebtRows<T extends { customer: Customer; balance: Money }>(rows: T[], filter: DebtFilter, query = '', day?: DebtDay): T[] {
  const kept = rows.filter(
    (r) =>
      (filter === 'owing' ? r.balance > 0 : filter === 'hidden' ? !!r.customer.hidden_at : !r.customer.hidden_at) &&
      (!day || day.byCustomer.has(r.customer.id)),
  );
  if (!query.trim()) return kept;
  const hit = new Set(searchCustomers(kept.map((r) => r.customer), query).map((c) => c.id));
  return kept.filter((r) => hit.has(r.customer.id));
}

const digits = (phone: string | null) => (phone ?? '').replace(/\D/g, '');

/** "0903 ••• 812". */
export function maskPhone(phone: string): string {
  const d = digits(phone);
  return d.length >= 7 ? `${d.slice(0, 4)} ••• ${d.slice(-3)}` : phone;
}

/**
 * Dòng phụ của khách trong Sổ nợ: mô tả + SĐT che bớt; khách từng trả nợ và nay hết nợ thì "Đã trả hết · ngày trả gần nhất".
 * Dư nợ 0 mà chưa trả lần nào ⇒ chưa từng nợ. Luôn giữ mô tả để phân biệt hai khách trùng tên.
 */
export function customerSubtitle(c: Pick<Customer, 'description' | 'phone'>, balance: Money, lastPaidAt: string | undefined): string {
  const detail = balance === 0 && lastPaidAt ? `Đã trả hết · ${shortDate(businessDate(new Date(lastPaidAt)))}` : c.phone && maskPhone(c.phone);
  return [c.description, detail].filter(Boolean).join(' · ');
}

/** Khách khác có cùng SĐT (chỉ so phần chữ số), để cảnh báo khi sửa khách. Trùng cả khách đang hiện lẫn khách ẩn ⇒ trả khách đang hiện. */
export function findSamePhone(customers: Customer[], phone: string, exceptId: string): Customer | null {
  const d = digits(phone);
  if (!d) return null;
  const same = customers.filter((c) => c.id !== exceptId && !c.merged_into_id && digits(c.phone) === d);
  return same.find((c) => !c.hidden_at) ?? same[0] ?? null;
}

/**
 * Thu nợ: số tiền nguyên dương và không vượt dư nợ hiện có (không để khách thành "nợ âm").
 * Trả lý do không hợp lệ, hoặc null nếu được.
 */
export function debtPaymentProblem(amount: Money | null, balance: Money): string | null {
  if (balance <= 0) return 'Khách này không còn nợ';
  if (amount === null || !Number.isInteger(amount) || amount <= 0) return 'Nhập số tiền thu';
  if (amount > balance) return 'Số tiền lớn hơn dư nợ';
  return null;
}

/** Một dòng món trong khoản nợ: tên + số lượng + tên topping. */
export interface DebtItem {
  name: string;
  qty: number;
  toppings: string[];
}

/** Đơn ghi nợ (khoản nợ) kèm món. */
export interface DebtHistoryOrder {
  id: string;
  code: string;
  paid_at: string;
  total: Money;
  items: DebtItem[];
}

export interface DebtHistoryPayment {
  id: string;
  at: string;
  amount: Money;
  method: 'cash' | 'transfer';
}

export interface DebtHistory {
  orders: DebtHistoryOrder[];
  payments: DebtHistoryPayment[];
}

/** "2 Xôi gà (trứng, chả), 1 Trà đá". */
export function debtItemsText(items: DebtItem[]): string {
  return items
    .map((i) => `${i.qty} ${i.name}${i.toppings.length ? ` (${i.toppings.join(', ')})` : ''}`)
    .join(', ');
}

export interface OpenDebtOrder extends DebtHistoryOrder {
  /** Phần còn nợ của đơn này (≤ total). */
  remaining: Money;
}

/**
 * Các khoản nợ còn chưa trả: tiền khách đã trả trừ dần vào đơn cũ nhất trước.
 * Trả mới nhất ở trên.
 */
export function openDebtOrders(orders: DebtHistoryOrder[], paidTotal: Money): OpenDebtOrder[] {
  let paid = Math.max(0, paidTotal);
  const out: OpenDebtOrder[] = [];
  for (const o of [...orders].sort((a, b) => a.paid_at.localeCompare(b.paid_at))) {
    const used = Math.min(paid, o.total);
    paid -= used;
    if (o.total - used > 0) out.push({ ...o, remaining: o.total - used });
  }
  return out.reverse();
}

// ---------------------------------------------------------------- thu nợ theo đơn (ADR 0012)

/** Trạng thái đơn ghi nợ: đã nằm trong một lần thu nợ (`debt_payment_orders`) hay chưa. */
export type DebtOrderStatus = 'unpaid' | 'paid';

export const DEBT_ORDER_STATUS_LABEL: Record<DebtOrderStatus, string> = { unpaid: 'Chưa trả', paid: 'Đã trả' };

/** Một dòng `debt_payment_orders`. */
export interface DebtPaymentOrderLink {
  payment_id: string;
  order_id: string;
}

/** Tập đơn nợ đã trả. */
export function paidDebtOrderIds(links: readonly Pick<DebtPaymentOrderLink, 'order_id'>[]): Set<string> {
  return new Set(links.map((l) => l.order_id));
}

export function debtOrderStatus(orderId: string, paidIds: ReadonlySet<string>): DebtOrderStatus {
  return paidIds.has(orderId) ? 'paid' : 'unpaid';
}

/** Các đơn chưa trả, cũ nhất trước (màn thu nợ, bill nợ). */
export function unpaidDebtOrders<T extends { id: string; paid_at: string }>(orders: readonly T[], paidIds: ReadonlySet<string>): T[] {
  return orders.filter((o) => !paidIds.has(o.id)).sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.id.localeCompare(b.id));
}

/**
 * Số tiền của lần thu = tổng các đơn đã tick (không sửa được). Chỉ tính đơn có trong `orders`
 * (danh sách đơn chưa trả đang hiện), bỏ đơn đã tick mà nay không còn (vừa được trả ở máy khác).
 */
export function pickedDebtTotal(orders: readonly { id: string; total: Money }[], picked: ReadonlySet<string>): Money {
  return orders.reduce((s, o) => (picked.has(o.id) ? s + o.total : s), 0);
}

/** Lý do chưa lưu được lần thu, hoặc null nếu được. */
export function debtPickProblem(orders: readonly { id: string; total: Money }[], picked: ReadonlySet<string>): string | null {
  if (orders.length === 0) return 'Khách này không còn nợ';
  if (!orders.some((o) => picked.has(o.id))) return 'Chọn ít nhất một đơn';
  return null;
}

/** Mã các đơn một lần thu đã trả, theo giờ ghi nợ. Lần thu cũ của tablet không gắn đơn ⇒ []. */
export function paymentOrderCodes(
  paymentId: string,
  links: readonly DebtPaymentOrderLink[],
  orders: readonly { id: string; code: string; paid_at: string }[],
): string[] {
  const ids = new Set(links.filter((l) => l.payment_id === paymentId).map((l) => l.order_id));
  return orders
    .filter((o) => ids.has(o.id))
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.id.localeCompare(b.id))
    .map((o) => o.code);
}

/** "trả cho A12, B03" ('' nếu lần thu không gắn đơn). */
export function paidForText(codes: readonly string[]): string {
  return codes.length ? `trả cho ${codes.join(', ')}` : '';
}

// ---------------------------------------------------------------- lọc theo ngày ghi nợ

/** Đơn ghi nợ (đã thanh toán, chưa xóa) cho lọc ngày. */
export interface DebtDayOrder {
  id: string;
  customer_id: string;
  total: Money;
  /** Lúc ghi nợ; sửa đơn / chuyển nợ vẫn giữ ngày này. */
  paid_at: string;
}

export interface DebtDayCustomer {
  /** Số đơn / tiền ghi nợ trong ngày. */
  orders: number;
  amount: Money;
  /** Phần của các đơn đó còn chưa trả. */
  unpaid: Money;
}

export interface DebtDay {
  /** Theo khách gốc; chỉ có khách có đơn ghi nợ trong ngày. */
  byCustomer: Map<string, DebtDayCustomer>;
  /** "Tổng dư nợ ngày X": tổng các đơn ghi nợ trong ngày còn chưa trả. */
  unpaid: Money;
  /** Số khách còn đơn chưa trả trong ngày. */
  owingCustomers: number;
  /** "Ghi nợ trong ngày N đơn · X". */
  orders: number;
  amount: Money;
  /** "Đã trả N đơn · X". */
  paidOrders: number;
  paidAmount: Money;
}

/** Số liệu Sổ nợ khi lọc một ngày `day` ("YYYY-MM-DD", ngày của `paid_at` theo giờ VN). */
export function debtDay(customers: Customer[], orders: readonly DebtDayOrder[], paidIds: ReadonlySet<string>, day: string, tz = TZ): DebtDay {
  const out: DebtDay = { byCustomer: new Map(), unpaid: 0, owingCustomers: 0, orders: 0, amount: 0, paidOrders: 0, paidAmount: 0 };
  for (const o of orders) {
    if (businessDate(o.paid_at, tz) !== day) continue;
    const root = rootCustomerId(customers, o.customer_id);
    const row = out.byCustomer.get(root) ?? { orders: 0, amount: 0, unpaid: 0 };
    row.orders += 1;
    row.amount += o.total;
    out.orders += 1;
    out.amount += o.total;
    if (paidIds.has(o.id)) {
      out.paidOrders += 1;
      out.paidAmount += o.total;
    } else {
      row.unpaid += o.total;
      out.unpaid += o.total;
    }
    out.byCustomer.set(root, row);
  }
  for (const r of out.byCustomer.values()) if (r.unpaid > 0) out.owingCustomers += 1;
  return out;
}
