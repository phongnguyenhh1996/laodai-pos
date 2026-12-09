import type { SupabaseClient } from '@supabase/supabase-js';
import { sortCatalog } from '@/domain/catalog';
import type { StaffDetails } from '@/domain/payroll';
import { withTagIds, type ProductTag, type TagsPlan } from '@/domain/tags';
import type { Combo, Menu, Point, Product, Staff, TabletProfile, Tag, Topping } from '@/domain/types';

/** Chuyển tiếp (ADR 0009): form quầy còn chọn "điểm bán" (= menu) đến ticket 4 của docs/plans/don-gian-hoa-quay.md. */
export type OwnerProfile = TabletProfile & { point_ids: string[] };

/** Toàn bộ danh mục cho màn Cài đặt (dữ liệu nhỏ: tải hết một lần, tải lại sau mỗi lần lưu). */
export interface OwnerCatalog {
  menus: Menu[];
  points: Point[];
  products: Product[];
  toppings: Topping[];
  combos: Combo[];
  /** Tag món đã lưu (kể cả đã ẩn: gõ lại đúng tên thì hiện lại tag cũ). */
  tags: Tag[];
  staff: Staff[];
  /** SĐT, CCCD, sinh nhật, lương ngày (chỉ chủ đọc được). Nhân viên chưa có dòng = chưa nhập. */
  staffDetails: StaffDetails[];
  profiles: OwnerProfile[];
}

export type SettingsTable = 'menus' | 'points' | 'products' | 'toppings' | 'combos' | 'tags' | 'staff' | 'tablet_profiles';

const COLUMNS: Record<SettingsTable, string> = {
  menus: 'id,name',
  points: 'id,name,menu_id,active,default_dine_type,sort',
  products: 'id,menu_id,name,price,sort,active,boxes_takeaway,boxes_dinein,plates_dinein,cans,image_path,tag_id',
  toppings: 'id,menu_id,name,price,extra_box_takeaway,sort,active',
  combos: 'id,menu_id,name,product_id,topping_ids,sort,active,tag_id',
  tags: 'id,name,text_color,bg_color,active',
  staff: 'id,name,active,sort',
  tablet_profiles:
    'id,name,menu_id,default_dine_type,default_boxes,default_plates,default_cans,default_float,count_items,auto_print_kitchen,auto_reprint_kitchen_on_edit,auto_print_bill',
};

export class SettingsError extends Error {}

function friendly(error: { code?: string; message: string }): string {
  if (error.code === '23505') return 'Tên này đã có, hãy đặt tên khác';
  if (error.code === '42501') return 'Không có quyền sửa cài đặt';
  return error.message;
}

async function rows<T>(client: SupabaseClient, table: SettingsTable): Promise<T[]> {
  if (table === 'points') return [];
  const { data, error } = await client.from(table).select(COLUMNS[table]);
  if (error) throw new SettingsError(`Không tải được dữ liệu: ${friendly(error)}`);
  return (data ?? []) as T[];
}

export async function loadOwnerCatalog(client: SupabaseClient): Promise<OwnerCatalog> {
  const [menus, points, products, productTags, toppings, combos, tags, staff, profiles, staffDetails] = await Promise.all([
    rows<Menu>(client, 'menus'),
    rows<Point>(client, 'points'),
    rows<Product>(client, 'products'),
    loadProductTags(client),
    rows<Topping>(client, 'toppings'),
    rows<Combo>(client, 'combos'),
    rows<Tag>(client, 'tags'),
    rows<Staff>(client, 'staff'),
    rows<TabletProfile>(client, 'tablet_profiles'),
    loadStaffDetails(client),
  ]);
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, 'vi');
  return {
    menus: [...menus].sort(byName),
    points: sortCatalog([...points, ...menuPoints(menus, profiles)]),
    products: sortCatalog(withTagIds(products, productTags)),
    toppings: sortCatalog(toppings),
    combos: sortCatalog(combos),
    tags: [...tags].sort(byName),
    staff: sortCatalog(staff),
    staffDetails,
    profiles: profiles.map((p) => ({ ...p, point_ids: [p.menu_id] })).sort(byName),
  };
}

/**
 * Chuyển tiếp (ADR 0009): bảng `points` đã bỏ, quầy trỏ thẳng menu. Màn cài đặt còn chọn "điểm bán" cho quầy ⇒
 * mỗi menu thành một điểm bán ảo trùng id menu (chọn điểm bán = chọn menu). Ticket 4 của docs/plans/don-gian-hoa-quay.md
 * thay bằng ô Menu + Loại đơn mặc định và bỏ đoạn này.
 */
function menuPoints(menus: readonly Menu[], profiles: ReadonlyArray<Pick<TabletProfile, 'menu_id' | 'default_dine_type'>>): Point[] {
  return menus.map((m) => ({
    id: m.id,
    name: m.name,
    menu_id: m.id,
    active: true,
    default_dine_type: profiles.find((p) => p.menu_id === m.id)?.default_dine_type ?? 'takeaway',
    sort: 0,
  }));
}

/** Bảng nối món ↔ tag (`product_tags`); không nằm trong `SettingsTable` vì không có `id` và được xóa dòng khi bỏ tag. */
async function loadProductTags(client: SupabaseClient): Promise<ProductTag[]> {
  const { data, error } = await client.from('product_tags').select('product_id,tag_id');
  if (error) throw new SettingsError(`Không tải được dữ liệu: ${friendly(error)}`);
  return (data ?? []) as ProductTag[];
}

/**
 * Tạo (id = null) hoặc sửa một dòng cài đặt. Không có xóa: ngừng bán / nghỉ việc = active=false.
 * Đổi giá ⇒ trigger ghi `price_history`; mọi thay đổi ⇒ trigger ghi `audit_log`.
 */
export async function saveSetting(
  client: SupabaseClient,
  table: SettingsTable,
  id: string | null,
  values: Record<string, unknown>,
): Promise<string> {
  // Chuyển tiếp (ADR 0009): không còn bảng `points` / cột `point_ids`.
  if (table === 'points') throw new SettingsError('Điểm bán đã bỏ: chọn menu ngay trong quầy');
  if (table === 'tablet_profiles' && 'point_ids' in values) {
    const { point_ids: _drop, ...rest } = values;
    values = rest;
  }
  if (id) {
    const { data, error } = await client.from(table).update(values).eq('id', id).select('id');
    if (error) throw new SettingsError(friendly(error));
    if (!data?.length) throw new SettingsError('Không lưu được (không có quyền hoặc dữ liệu không còn)');
    return id;
  }
  const { data, error } = await client.from(table).insert(values).select('id').single();
  if (error) throw new SettingsError(friendly(error));
  return (data as { id: string }).id;
}

/**
 * Ghi tag của món `productId` theo kế hoạch của `planTags` (gọi sau khi đã lưu món): ẩn / hiện lại tag, tạo tag mới,
 * rồi thêm / bỏ dòng `product_tags`. Mỗi bước ghi nhật ký qua trigger.
 */
export async function applyTagsPlan(client: SupabaseClient, productId: string, plan: TagsPlan): Promise<void> {
  for (const id of plan.hide) await saveSetting(client, 'tags', id, { active: false });
  for (const id of plan.reactivate) await saveSetting(client, 'tags', id, { active: true });
  const created: string[] = [];
  for (const values of plan.create) created.push(await saveSetting(client, 'tags', null, values));
  const link = [...plan.link, ...created];
  if (link.length) {
    const { error } = await client.from('product_tags').insert(link.map((tag_id) => ({ product_id: productId, tag_id })));
    if (error) throw new SettingsError(`Không gắn được tag: ${friendly(error)}`);
  }
  if (plan.unlink.length) {
    const { error } = await client.from('product_tags').delete().eq('product_id', productId).in('tag_id', plan.unlink);
    if (error) throw new SettingsError(`Không bỏ được tag: ${friendly(error)}`);
  }
}

export const STAFF_DETAILS_COLUMNS = 'id,phone,id_number,birthday,day_rate';

export async function loadStaffDetails(client: SupabaseClient): Promise<StaffDetails[]> {
  const { data, error } = await client.from('staff_details').select(STAFF_DETAILS_COLUMNS);
  if (error) throw new SettingsError(`Không tải được thông tin nhân viên: ${friendly(error)}`);
  return (data ?? []) as StaffDetails[];
}

/** Ghi SĐT / CCCD / sinh nhật / lương ngày của nhân viên `id` (tạo dòng nếu chưa có). Mỗi lần ghi ⇒ nhật ký. */
export async function saveStaffDetails(client: SupabaseClient, id: string, values: Omit<StaffDetails, 'id'>): Promise<void> {
  const { error } = await client.from('staff_details').upsert({ id, ...values });
  if (error) {
    if (error.code === '23514') throw new SettingsError('Số điện thoại, căn cước công dân hoặc sinh nhật không hợp lệ');
    throw new SettingsError(`Không lưu được thông tin nhân viên: ${friendly(error)}`);
  }
}

export interface PriceChange {
  id: string;
  old_price: number;
  new_price: number;
  changed_at: string;
}

export async function loadPriceHistory(
  client: SupabaseClient,
  type: 'product' | 'topping',
  entityId: string,
): Promise<PriceChange[]> {
  const { data, error } = await client
    .from('price_history')
    .select('id,old_price,new_price,changed_at')
    .eq('entity_type', type)
    .eq('entity_id', entityId)
    .order('changed_at', { ascending: false });
  if (error) throw new SettingsError(`Không tải được lịch sử giá: ${friendly(error)}`);
  return (data ?? []) as PriceChange[];
}
