import type { DineType, Money } from '@/domain/types';
import { readVietQr } from './vietqr';

/** Mẫu in chung cho phiếu bếp + bill (SPEC 12.5). Server luôn trả đủ trường (gộp với mặc định). */
export interface PrintTemplate {
  shop_name: string;
  phone: string;
  address: string;
  /** 0–3 dòng chân trang tự nhập. */
  footer: string[];
  code_size: 'large' | 'xlarge';
  /** Chuỗi VietQR tĩnh đọc từ ảnh QR chủ tải lên; '' = chưa có. Bill in mã này kèm số tiền Tổng + mã đơn. */
  pay_qr: string;
  bill: {
    shop_name: boolean;
    phone: boolean;
    address: boolean;
    time: boolean;
    dine: boolean;
    label: boolean;
    unit_price: boolean;
    thanks: boolean;
    no_bill_free: boolean;
    /** QR chuyển khoản (chỉ in khi đã có `pay_qr` và đơn trả bằng chuyển khoản hoặc là đơn ship). */
    pay_qr: boolean;
  };
  kitchen: {
    dine: boolean;
    label: boolean;
    time: boolean;
    toppings: boolean;
  };
}

export const DEFAULT_TEMPLATE: PrintTemplate = {
  shop_name: 'Lão Đại',
  phone: '',
  address: '',
  footer: [],
  code_size: 'large',
  pay_qr: '',
  bill: {
    shop_name: true,
    phone: true,
    address: true,
    time: true,
    dine: true,
    label: true,
    unit_price: true,
    thanks: true,
    no_bill_free: true,
    pay_qr: true,
  },
  kitchen: { dine: true, label: true, time: true, toppings: true },
};

/** Chỉ giữ các khóa có trong mặc định (mẫu cũ còn `kitchen.queue_no`, `bill.point` ⇒ bỏ, lưu lại không mang theo). */
function pickKnown<T extends Record<string, boolean>>(base: T, s: Partial<T> | undefined): T {
  const out = { ...base };
  for (const k of Object.keys(base) as Array<keyof T>) if (typeof s?.[k] === 'boolean') out[k] = s[k] as T[keyof T];
  return out;
}

/** Gộp mẫu từ server với mặc định (thiếu khóa / dữ liệu cũ vẫn in được). */
export function normalizeTemplate(t: Partial<PrintTemplate> | null | undefined): PrintTemplate {
  const s = t ?? {};
  return {
    ...DEFAULT_TEMPLATE,
    ...s,
    footer: Array.isArray(s.footer) ? s.footer.filter((x) => typeof x === 'string').slice(0, 3) : [],
    code_size: s.code_size === 'xlarge' ? 'xlarge' : 'large',
    pay_qr: typeof s.pay_qr === 'string' && readVietQr(s.pay_qr) ? s.pay_qr : '',
    bill: pickKnown(DEFAULT_TEMPLATE.bill, s.bill),
    kitchen: pickKnown(DEFAULT_TEMPLATE.kitchen, s.kitchen),
  };
}

export interface PrintDocItem {
  name: string;
  qty: number;
  unit_price: Money;
  toppings: Array<{ name: string; price: Money }>;
}

/**
 * Nội dung in của một đơn (server dựng: `private.print_doc`). Cố ý KHÔNG có hình thức thanh toán, tiền khách đưa,
 * khách nợ, tên nhân viên.
 */
export interface PrintDoc {
  order_id: string;
  code: string;
  status: string;
  dine_type: DineType;
  label: string | null;
  table_no: string | null;
  created_at: string;
  paid_at: string | null;
  edited_at: string | null;
  /** Phí ship (đã nằm trong `total`); server cũ không gửi ⇒ không in dòng phí. */
  ship_fee?: Money;
  total: Money;
  /** Đơn thanh toán bằng chuyển khoản ⇒ bill in QR. Chỉ là cờ, không phải hình thức thanh toán; server cũ không gửi ⇒ không in QR. */
  transfer?: boolean;
  /** Chỉ đơn ship: tên / SĐT khách, địa chỉ ship (null nếu chưa có). Đơn khác server không gửi. */
  ship_name?: string | null;
  ship_phone?: string | null;
  ship_address?: string | null;
  items: PrintDocItem[];
}

/** Món thêm / bớt khi sửa đơn (phiếu bếp "ĐÃ SỬA"). */
export interface EditLine {
  name: string;
  qty: number;
  toppings: string[];
}

export interface KitchenEdit {
  at: string;
  added: EditLine[];
  removed: EditLine[];
}

export type PrintKind = 'kitchen' | 'bill' | 'test';

export type FontSize = 'small' | 'normal' | 'large' | 'code' | 'code_xl';

export type Line =
  | { type: 'text'; text: string; size: FontSize; align: 'left' | 'center' | 'right'; bold?: boolean; invert?: boolean }
  /** Hai cột: trái tự xuống dòng, phải căn phải (tên món — thành tiền). */
  | { type: 'row'; left: string; right: string; size: FontSize; bold?: boolean }
  | { type: 'rule'; dashed?: boolean }
  /** Mã QR căn giữa, cạnh tối đa `px` điểm (đã gồm lề trắng). */
  | { type: 'qr'; data: string; px: number }
  | { type: 'gap'; px: number };
