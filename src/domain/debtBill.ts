import { customerLabel, debtItemsText, type DebtItem } from './debt';
import { formatVnd } from './money';
import { bankNote } from './text';
import { TZ } from './time';
import type { Customer, Money } from './types';

/**
 * Bill nợ (SPEC màn chủ số 5): ảnh gửi khách qua bảng chia sẻ của máy. Chỉ có các đơn chưa trả và dư nợ;
 * không có các lần đã trả. Luôn là toàn bộ dư nợ, không theo bộ lọc ngày. Khác bill bán hàng (không bao giờ có nợ).
 */

/** Đơn ghi nợ chưa trả kèm món. */
export interface DebtBillOrderInput {
  id: string;
  code: string;
  paid_at: string;
  total: Money;
  items: DebtItem[];
}

export interface DebtBillOrder {
  /** "24/12" theo giờ VN, ngày ghi nợ. */
  date: string;
  code: string;
  total: Money;
  /** Mỗi món một dòng: "1 Cơm gà xối mỡ (trứng)". */
  lines: string[];
}

export interface DebtBill {
  /** "Anh Tuấn (Garage Hòa Bình)". */
  customer: string;
  /** Lúc lập bill. */
  created_at: string;
  /** Cũ nhất trước. */
  orders: DebtBillOrder[];
  /** Dư nợ = tổng các đơn chưa trả; cũng là số tiền của QR. */
  balance: Money;
  /** Nội dung chuyển khoản của QR: "Tra no Anh Tuan" (không dấu, ≤ 25 ký tự). */
  transfer_note: string;
}

const ddmm = (at: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(new Date(at));

/** Dựng nội dung bill nợ từ các đơn chưa trả của khách. */
export function buildDebtBill(input: {
  customer: Pick<Customer, 'name' | 'description'>;
  unpaid: readonly DebtBillOrderInput[];
  now?: Date;
  tz?: string;
}): DebtBill {
  const tz = input.tz ?? TZ;
  const orders = [...input.unpaid].sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.id.localeCompare(b.id));
  return {
    customer: customerLabel(input.customer),
    created_at: (input.now ?? new Date()).toISOString(),
    orders: orders.map((o) => ({ date: ddmm(o.paid_at, tz), code: o.code, total: o.total, lines: o.items.map((i) => debtItemsText([i])) })),
    balance: orders.reduce((s, o) => s + o.total, 0),
    transfer_note: bankNote(`Tra no ${input.customer.name}`),
  };
}

/** Các ô của mẫu tin bill nợ. */
export const DEBT_BILL_FIELDS = ['khach', 'du_no', 'quan'] as const;

/**
 * Điền mẫu tin bill nợ: `{khach}` = tên khách, `{du_no}` = dư nợ ("355.000"), `{quan}` = tên quán.
 * Ô lạ (vd. `{abc}`) giữ nguyên; điền một lượt nên giá trị có chứa `{…}` không bị thay tiếp.
 */
export function fillDebtBillMessage(template: string, values: { khach: string; du_no: Money; quan: string }): string {
  const v: Record<string, string> = { khach: values.khach.trim(), du_no: formatVnd(values.du_no), quan: values.quan.trim() };
  return template.replace(/\{(\w+)\}/g, (all, key: string) => v[key] ?? all);
}
