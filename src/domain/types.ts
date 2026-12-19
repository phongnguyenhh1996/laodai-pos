// Kiểu dữ liệu nghiệp vụ dùng chung cho client, test và fixture đối soát.
// Tiền là số nguyên VND.

export type Money = number;
export type DineType = 'dinein' | 'takeaway' | 'delivery';
/** Mặc định của quầy chỉ là Tại chỗ / Mang về; Ship do nhân viên chọn từng đơn. */
export type DefaultDineType = Exclude<DineType, 'delivery'>;

export const DINE_LABELS: Record<DineType, string> = { dinein: 'Tại chỗ', takeaway: 'Mang về', delivery: 'Ship' };
export type OrderStatus = 'open' | 'served' | 'paid' | 'deleted';
export type PaymentMethod = 'cash' | 'transfer' | 'debt';
export type AdjustmentKind = 'boxes' | 'plates' | 'cans' | 'cash';
import type { CountItem } from '../../supabase/functions/_shared/reconcile';
/** Những thứ nhân viên đếm khi đóng ca (bật/tắt theo quầy). */
export type { CountItem };
export const COUNT_ITEMS: readonly CountItem[] = ['cash', 'boxes', 'plates', 'cans'];
/** Quầy cũ / chưa đặt: đếm tiền mặt, hộp, dĩa (chưa đếm lon). */
export const DEFAULT_COUNT_ITEMS: readonly CountItem[] = ['cash', 'boxes', 'plates'];
export type DeleteReason = 'mistake' | 'customer_left' | 'customer_changed' | 'other';

export interface Settings {
  wait_yellow_min: number;
  wait_red_min: number;
  timezone: string;
  daily_summary_time: string; // "14:30"
}

export interface Menu {
  id: string;
  name: string;
}

export interface TabletProfile {
  id: string;
  name: string;
  /** Menu quầy bán (ADR 0009). */
  menu_id: string;
  /** Mặc định Tại chỗ / Mang về khi tạo đơn ở quầy này. */
  default_dine_type: DefaultDineType;
  default_boxes: number;
  default_plates: number;
  default_cans: number;
  default_float: Money;
  /** Các thứ phải đếm khi đóng ca; ca chụp lại lúc mở ⇒ đổi công tắc áp dụng từ ca sau. */
  count_items: CountItem[];
  /** Công tắc in tự động (SPEC 12.2). Thiếu (dữ liệu cũ) ⇒ coi như bật. In tay lúc nào cũng in được. */
  auto_print_kitchen?: boolean;
  auto_reprint_kitchen_on_edit?: boolean;
  auto_print_bill?: boolean;
  /** Giờ tự đóng ca ("HH:MM" hoặc "HH:MM:SS", giờ quán); null / thiếu = tắt. */
  auto_close_at?: string | null;
}

export interface Staff {
  id: string;
  name: string;
  active: boolean;
  sort: number;
}

export interface Product {
  id: string;
  menu_id: string;
  name: string;
  price: Money;
  sort: number;
  active: boolean;
  boxes_takeaway: number;
  boxes_dinein: number;
  plates_dinein: number;
  /** Lon mỗi phần (nước uống), tính như nhau cho mọi loại đơn. */
  cans: number;
  /** Ảnh món: đường dẫn trong bucket `product-images` (`products/<id>/<uuid>.webp` hoặc `.jpg`), null = chưa có (ADR 0007). */
  image_path: string | null;
  /** Tag món hiện trên thẻ thực đơn (`tags.id`), null / thiếu = không tag. Cột cũ: thay bằng `tag_ids`. */
  tag_id?: string | null;
  /** Các tag của món (`product_tags`), làm nhóm lọc ở màn bán. Thiếu / rỗng = không tag. */
  tag_ids?: string[];
}

/** Tag món: badge chủ tự đặt trên thẻ món / combo (tên + màu chữ + màu nền). Ẩn = active=false, không xóa cứng. */
/**
 * Bàn của một quầy (`tables`, ADR 0010). Đơn lưu **tên** bàn vào `table_no`, không trỏ `id`.
 * Ẩn bàn = active=false; tên không trùng trong quầy (chỉ xét bàn đang dùng). Quầy luôn có ít nhất 1 bàn đang dùng.
 */
export interface DiningTable {
  id: string;
  tablet_profile_id: string;
  /** ≤ 10 ký tự như `orders.table_no`. */
  name: string;
  sort: number;
  active: boolean;
}

export interface Tag {
  id: string;
  name: string;
  /** Mã hex thường `#rrggbb`, chọn từ bảng màu có sẵn (`TAG_TEXT_COLORS`). */
  text_color: string;
  bg_color: string;
  active: boolean;
}

export interface Topping {
  id: string;
  menu_id: string;
  name: string;
  price: Money;
  extra_box_takeaway: boolean;
  sort: number;
  active: boolean;
}

export interface Combo {
  id: string;
  menu_id: string;
  name: string;
  product_id: string;
  topping_ids: string[];
  sort: number;
  active: boolean;
  /** Tag món hiện trên thẻ thực đơn (`tags.id`), null / thiếu = không tag. */
  tag_id?: string | null;
}

export interface ToppingSnap {
  id: string;
  name: string;
  price: Money;
  extra_box: boolean;
}

export interface OrderItem {
  id: string;
  product_id: string;
  name_snap: string;
  unit_price_snap: Money;
  qty: number;
  toppings_snap: ToppingSnap[];
}

/** Kiểu ship (SPEC 4.2): `shop` quán ship, `external` shipper ngoài. Không phải đơn ship ⇒ `shop`. */
export type ShipMode = 'shop' | 'external';

export const SHIP_MODE_LABELS: Record<ShipMode, string> = { shop: 'Quán ship', external: 'Shipper ngoài' };

/** Mặc định cho đơn ship mới = đơn ship gần nhất của ca (RPC `shift_ship_defaults`). */
export interface ShipDefaults {
  ship_mode: ShipMode;
  ship_fee: Money;
  ship_payout: Money;
}

export interface Order {
  id: string;
  device_seq: number;
  tablet_profile_id: string;
  code: string;
  label: string | null;
  table_no: string | null;
  dine_type: DineType;
  /** Địa chỉ giao (chỉ đơn ship, bắt buộc). */
  address: string | null;
  status: OrderStatus;
  opened_shift_id: string;
  paid_shift_id: string | null;
  created_at: string;
  served_at: string | null;
  paid_at: string | null;
  deleted_at: string | null;
  delete_reason: DeleteReason | null;
  /** Phí ship (chỉ đơn ship, 0 nếu không có), đã nằm trong `total`. */
  ship_fee: Money;
  /** Kiểu ship; không phải đơn ship ⇒ `shop`. */
  ship_mode: ShipMode;
  /** Tiền mặt lấy từ két trả shipper ngoài (chỉ `external`); KHÔNG nằm trong `total`. */
  ship_payout: Money;
  /** Tiền món + phí ship. */
  total: Money;
  payment_method: PaymentMethod | null;
  cash_given: Money | null;
  /** Khách ghi nợ, hoặc khách của đơn ship (giữ cả khi trả tiền mặt / chuyển khoản). */
  customer_id: string | null;
  owner_edited: boolean;
  items: OrderItem[];
}

export interface Shift {
  id: string;
  tablet_profile_id: string;
  staff_id: string;
  opened_at: string;
  closed_at: string | null;
  open_boxes: number;
  open_plates: number;
  open_cans: number;
  open_float: Money;
  count_items: CountItem[];
  close_boxes_left: number | null;
  close_plates_left: number | null;
  close_cans_left: number | null;
  close_cash_counted: Money | null;
  status: 'open' | 'closed';
  recalculated_at: string | null;
}

export interface ShiftAdjustment {
  id: string;
  shift_id: string;
  kind: AdjustmentKind;
  qty: number;
  note: string | null;
  at: string;
}

/** Khoản chi giữa ca (`shift_expenses`, SPEC 4.9): tiền mặt lấy từ két. Hủy = `voided_at`, không xóa. */
export interface ShiftExpense {
  id: string;
  shift_id: string;
  /** > 0, bội 1.000. */
  amount: Money;
  note: string;
  /** `owner` ⇒ nhãn "Chủ ghi"; nhân viên không hủy được. */
  actor_kind: 'staff' | 'owner';
  staff_id: string | null;
  at: string;
  voided_at: string | null;
  void_actor_kind: 'staff' | 'owner' | null;
}

export interface Customer {
  id: string;
  name: string;
  description: string | null;
  phone: string | null;
  /** Địa chỉ giao gần nhất (đơn ship): chọn khách ⇒ điền sẵn. */
  address: string | null;
  merged_into_id: string | null;
  /** Khách ẩn: thời điểm chủ ẩn ở Sổ nợ; null = đang hiện. */
  hidden_at: string | null;
}

export interface DebtPayment {
  id: string;
  customer_id: string;
  amount: Money;
  method: 'cash' | 'transfer';
  shift_id: string | null;
  at: string;
}
