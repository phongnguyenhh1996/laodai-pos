import type { SupabaseClient } from '@supabase/supabase-js';
import type { MenuSale, SoldOut } from '@/domain/catalog';
import { withTagIds, type ProductTag } from '@/domain/tags';
import type { Combo, Customer, Menu, Money, Point, Product, Staff, TabletProfile, Tag, Topping } from '@/domain/types';

/**
 * Danh mục của tablet: menu, món, topping, combo, điểm bán, nhân viên, hồ sơ tablet, ngưỡng màu chờ,
 * khách nợ + dư nợ. Tải bằng phiên vai trò `tablet` (RLS chỉ cho đọc đúng những thứ này), giữ trong bộ nhớ;
 * chủ đổi cài đặt ⇒ server báo qua Realtime (`live_pulse`) và tablet tải lại ngay.
 */

export interface TabletConfig {
  wait_yellow_min: number;
  wait_red_min: number;
  timezone: string;
}

export interface CatalogData {
  profile: TabletProfile;
  menus: Menu[];
  points: Point[];
  products: Product[];
  toppings: Topping[];
  combos: Combo[];
  /** Tag món (nhóm lọc ở màn bán; món nào gắn tag nào nằm ở `Product.tag_ids`). Thiếu ⇒ không có nhóm. */
  tags?: Tag[];
  staff: Staff[];
  config: TabletConfig;
  /** Danh sách khách (gợi ý khi ghi nợ / thu nợ / chọn khách đơn ship) và dư nợ theo khách gốc. */
  customers: Customer[];
  balances: Record<string, Money>;
  /** Món / topping báo hết hôm nay ở các điểm bán của quầy (thiếu ⇒ không có gì hết). */
  sold_out?: SoldOut[];
  /** Số bán 30 ngày gần nhất để xếp bảng chọn (thiếu ⇒ theo thứ tự chủ nhập). */
  sales?: MenuSale[];
}

export interface Catalog extends CatalogData {
  /** Thời điểm BẮT ĐẦU tải: mọi thao tác server nhận trước thời điểm này đã nằm trong danh mục. */
  fetched_at: string;
}

/** Nguồn danh mục (server). Lỗi mạng / hết phiên ⇒ ném lỗi, danh mục cũ được giữ nguyên. */
export type CatalogSource = (profileId: string) => Promise<CatalogData>;

export class CatalogFetchError extends Error {}

const COLUMNS = {
  menus: 'id,name',
  products: 'id,menu_id,name,price,sort,active,boxes_takeaway,boxes_dinein,plates_dinein,cans,image_path,tag_id',
  toppings: 'id,menu_id,name,price,extra_box_takeaway,sort,active',
  combos: 'id,menu_id,name,product_id,topping_ids,sort,active,tag_id',
  tags: 'id,name,text_color,bg_color,active',
  product_tags: 'product_id,tag_id',
  staff: 'id,name,active,sort',
  customers: 'id,name,description,phone,address,merged_into_id',
} as const;

const PROFILE_COLUMNS =
  'id,name,menu_id,default_dine_type,default_boxes,default_plates,default_cans,default_float,count_items,auto_print_kitchen,auto_reprint_kitchen_on_edit,auto_print_bill';

/**
 * Chuyển tiếp (ADR 0009): bảng `points` đã bỏ, quầy trỏ thẳng menu. Màn tablet còn đọc "điểm bán" ⇒ dựng
 * một điểm bán ảo trùng id quầy. Ticket 3 của docs/plans/don-gian-hoa-quay.md bỏ hẳn `points` / `point_ids`.
 */
function profilePoint(p: TabletProfile): Point {
  return { id: p.id, name: p.name, menu_id: p.menu_id, active: true, default_dine_type: p.default_dine_type, sort: 0 };
}

export function createSupabaseCatalogSource(client: SupabaseClient): CatalogSource {
  return async (profileId) => {
    const table = async <T>(name: keyof typeof COLUMNS): Promise<T[]> => {
      const { data, error } = await client.from(name).select(COLUMNS[name]);
      if (error) throw new CatalogFetchError(`Không tải được ${name}: ${error.message}`);
      return (data ?? []) as T[];
    };
    const profileQuery = async (): Promise<TabletProfile> => {
      const { data, error } = await client.from('tablet_profiles').select(PROFILE_COLUMNS).eq('id', profileId);
      if (error) throw new CatalogFetchError(`Không tải được thông tin quầy: ${error.message}`);
      // RLS: phiên không phải tablet của hồ sơ này (hết phiên, anon) ⇒ 0 dòng. Không được lưu danh mục rỗng.
      const p = (data as Array<Omit<TabletProfile, 'point_ids'>> | null)?.[0];
      if (!p) throw new CatalogFetchError('Không đọc được thông tin quầy (phiên của máy không hợp lệ)');
      return { ...p, point_ids: [p.id] };
    };
    const configQuery = async (): Promise<TabletConfig> => {
      const { data, error } = await client.rpc('tablet_config');
      if (error) throw new CatalogFetchError(`Không tải được cấu hình: ${error.message}`);
      if (!data) throw new CatalogFetchError('Không tải được cấu hình');
      return data as TabletConfig;
    };
    const balancesQuery = async (): Promise<Record<string, Money>> => {
      const { data, error } = await client.rpc('customer_balances');
      if (error) throw new CatalogFetchError(`Không tải được dư nợ: ${error.message}`);
      return Object.fromEntries(((data ?? []) as Array<{ customer_id: string; balance: number }>).map((r) => [r.customer_id, r.balance]));
    };
    const soldOutQuery = async (): Promise<SoldOut[]> => {
      const { data, error } = await client.rpc('sold_out_today');
      if (error) throw new CatalogFetchError(`Không tải được món hết: ${error.message}`);
      return (data ?? []) as SoldOut[];
    };
    const salesQuery = async (): Promise<MenuSale[]> => {
      const { data, error } = await client.rpc('menu_sales');
      if (error) throw new CatalogFetchError(`Không tải được số bán: ${error.message}`);
      return ((data ?? []) as MenuSale[]).map((r) => ({ ...r, qty: Number(r.qty) }));
    };
    const [profile, config, menus, products, productTags, toppings, combos, tags, staff, customers, balances, sold_out, sales] = await Promise.all([
      profileQuery(),
      configQuery(),
      table<Menu>('menus'),
      table<Product>('products'),
      table<ProductTag>('product_tags'),
      table<Topping>('toppings'),
      table<Combo>('combos'),
      table<Tag>('tags'),
      table<Staff>('staff'),
      table<Customer>('customers'),
      balancesQuery(),
      soldOutQuery(),
      salesQuery(),
    ]);
    return { profile, config, menus, points: [profilePoint(profile)], products: withTagIds(products, productTags), toppings, combos, tags, staff, customers, balances, sold_out, sales };
  };
}
