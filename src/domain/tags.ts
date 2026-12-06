// Tag món (docs/plans/tag-mon.md): badge chủ tự đặt trên thẻ món / combo của thực đơn.
// Không có màn quản lý tag: chủ gõ tên + chọn màu ngay trong form món / combo; lúc lưu món, tag được dùng lại
// (trùng tên, không phân biệt hoa thường) hoặc tạo mới. Hàm ở đây quyết định việc đó, không đụng Supabase.
import { CatalogError } from './catalog';
import type { Combo, Product, Tag } from './types';

export const TAG_NAME_MAX = 16;

export interface TagColor {
  value: string;
  label: string;
}

/** Bảng màu chữ có sẵn (không có ô nhập hex). Phần tử đầu là mặc định của tag mới. */
export const TAG_TEXT_COLORS: readonly TagColor[] = [
  { value: '#ffffff', label: 'Trắng' },
  { value: '#111111', label: 'Đen' },
  { value: '#c62208', label: 'Cam đậm' },
  { value: '#b91c1c', label: 'Đỏ' },
  { value: '#a16207', label: 'Vàng đậm' },
  { value: '#15803d', label: 'Xanh lá' },
  { value: '#1d4ed8', label: 'Xanh dương' },
  { value: '#7e22ce', label: 'Tím' },
];

/** Bảng màu nền có sẵn. Phần tử đầu là mặc định của tag mới (cam thương hiệu, chữ trắng). */
export const TAG_BG_COLORS: readonly TagColor[] = [
  { value: '#fe4e10', label: 'Cam' },
  { value: '#dc2626', label: 'Đỏ' },
  { value: '#eab308', label: 'Vàng' },
  { value: '#16a34a', label: 'Xanh lá' },
  { value: '#2563eb', label: 'Xanh dương' },
  { value: '#9333ea', label: 'Tím' },
  { value: '#111111', label: 'Đen' },
  { value: '#ffffff', label: 'Trắng' },
  { value: '#ffe6d4', label: 'Cam nhạt' },
  { value: '#fee2e2', label: 'Đỏ nhạt' },
  { value: '#dcfce7', label: 'Xanh lá nhạt' },
  { value: '#dbeafe', label: 'Xanh dương nhạt' },
];

export const DEFAULT_TAG_TEXT = TAG_TEXT_COLORS[0].value;
export const DEFAULT_TAG_BG = TAG_BG_COLORS[0].value;

const HEX = /^#[0-9a-f]{6}$/;
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi');

/** Tag đang hiện của món / combo: thiếu, không tìm thấy hoặc đã ẩn ⇒ null (không có badge). */
export function visibleTag(tagId: string | null | undefined, tags: readonly Tag[] | undefined): Tag | null {
  if (!tagId) return null;
  const t = tags?.find((x) => x.id === tagId);
  return t?.active ? t : null;
}

/** Tag gợi ý trong form: đang dùng (active), xếp theo tên. */
export function savedTags(tags: readonly Tag[]): Tag[] {
  return tags.filter((t) => t.active).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/** Tag cùng tên (không phân biệt hoa thường), kể cả tag đã ẩn. */
export function findTagByName(name: string, tags: readonly Tag[]): Tag | undefined {
  return name.trim() ? tags.find((t) => sameName(t.name, name)) : undefined;
}

/** Số món + combo đang gắn tag này (để báo "Đang gắn ở N món" khi đổi màu / ẩn tag). */
export function tagUsage(tagId: string, products: readonly Pick<Product, 'tag_id'>[], combos: readonly Pick<Combo, 'tag_id'>[]): number {
  return products.filter((p) => p.tag_id === tagId).length + combos.filter((c) => c.tag_id === tagId).length;
}

/** Tag chủ đang nhập trong form món / combo. Tên trống = không gắn tag. */
export interface TagDraft {
  name: string;
  text_color: string;
  bg_color: string;
}

export type TagPlan =
  | { kind: 'none' }
  /** Dùng tag đã có; `update` khác null ⇒ ghi lại tên / màu (đổi theo ở mọi món đang gắn) hoặc hiện lại tag đã ẩn. */
  | { kind: 'existing'; id: string; update: Omit<Tag, 'id'> | null }
  | { kind: 'new'; values: Omit<Tag, 'id'> };

/** Quyết định tag sẽ gắn khi lưu món / combo. Dữ liệu sai ⇒ CatalogError (form hiện lỗi, chưa ghi gì). */
export function planTag(draft: TagDraft, tags: readonly Tag[]): TagPlan {
  const name = draft.name.trim().replace(/\s+/g, ' ');
  if (!name) return { kind: 'none' };
  if ([...name].length > TAG_NAME_MAX) throw new CatalogError(`Tên tag tối đa ${TAG_NAME_MAX} ký tự`);
  const text_color = draft.text_color.toLowerCase();
  const bg_color = draft.bg_color.toLowerCase();
  if (!HEX.test(text_color) || !HEX.test(bg_color)) throw new CatalogError('Chọn màu chữ và màu nền cho tag');
  if (text_color === bg_color) throw new CatalogError('Màu chữ và màu nền của tag phải khác nhau');
  const values = { name, text_color, bg_color, active: true };
  const old = findTagByName(name, tags);
  if (!old) return { kind: 'new', values };
  const same = old.name === name && old.text_color === text_color && old.bg_color === bg_color && old.active;
  return { kind: 'existing', id: old.id, update: same ? null : values };
}
