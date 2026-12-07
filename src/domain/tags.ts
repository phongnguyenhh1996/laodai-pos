// Tag món (SPEC 4.11, docs/plans/menu-dang-dong.md): nhóm chủ tự đặt để lọc thực đơn ở màn bán, một món nhiều tag.
// Không có màn quản lý tag: chủ chọn / gõ tag ngay trong form món; lúc lưu món, tag được dùng lại
// (trùng tên, không phân biệt hoa thường) hoặc tạo mới. Hàm ở đây quyết định việc đó, không đụng Supabase.
import { CatalogError } from './catalog';
import type { Product, Tag } from './types';

export const TAG_NAME_MAX = 16;

/** Màu ghi cho tag mới: cột `text_color` / `bg_color` còn bắt buộc nhưng không còn ai đọc (tag không hiện thành badge). */
export const DEFAULT_TAG_TEXT = '#ffffff';
export const DEFAULT_TAG_BG = '#fe4e10';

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

/** Số món đang gắn tag này (để báo "N món đang gắn" khi ẩn tag). */
export function tagUsage(tagId: string, products: readonly Pick<Product, 'tag_ids'>[]): number {
  return products.filter((p) => p.tag_ids?.includes(tagId)).length;
}

/** Một dòng của bảng nối `product_tags`: món gắn tag. */
export interface ProductTag {
  product_id: string;
  tag_id: string;
}

/** Gắn `tag_ids` (từ `product_tags`) vào từng món; món không có dòng nào ⇒ `[]`. Giữ thứ tự món. */
export function withTagIds<P extends Pick<Product, 'id'>>(products: readonly P[], links: readonly ProductTag[]): Array<P & { tag_ids: string[] }> {
  const byProduct = new Map<string, string[]>();
  for (const l of links) byProduct.set(l.product_id, [...(byProduct.get(l.product_id) ?? []), l.tag_id]);
  return products.map((p) => ({ ...p, tag_ids: byProduct.get(p.id) ?? [] }));
}

/** Tag chủ đang chọn trong form món (ghi khi bấm Lưu). */
export interface TagsDraft {
  /** Tên các tag gắn cho món: tag đã lưu hoặc tên mới. */
  names: readonly string[];
  /** Ô "Thêm tag mới" còn chữ chưa bấm Thêm: lưu món thì gắn luôn. */
  input: string;
  /** Tag chủ bấm ẩn khỏi danh sách (`active=false`). */
  hideIds: readonly string[];
}

/** Việc cần ghi khi lưu món: tag mới tạo rồi gắn, tag ẩn hiện lại, tag ẩn đi, dòng `product_tags` thêm / bỏ. */
export interface TagsPlan {
  create: Omit<Tag, 'id'>[];
  reactivate: string[];
  hide: string[];
  link: string[];
  unlink: string[];
}

/** Gọn khoảng trắng; trống ⇒ ''. */
export const cleanTagName = (name: string) => name.trim().replace(/\s+/g, ' ');

/**
 * Quyết định việc ghi tag khi lưu món. `current` = `tag_ids` món đang có (món mới ⇒ []).
 * Tag đã ẩn mà món vẫn gắn thì giữ nguyên dòng (không hiện trong form, gõ lại tên ⇒ hiện lại).
 * Dữ liệu sai ⇒ CatalogError (form hiện lỗi, chưa ghi gì).
 */
export function planTags(draft: TagsDraft, current: readonly string[], tags: readonly Tag[]): TagsPlan {
  const plan: TagsPlan = { create: [], reactivate: [], hide: [], link: [], unlink: [] };
  const wanted = new Set<string>();
  const newNames: string[] = [];
  for (const raw of [...draft.names, draft.input]) {
    const name = cleanTagName(raw);
    if (!name) continue;
    if ([...name].length > TAG_NAME_MAX) throw new CatalogError(`Tên tag tối đa ${TAG_NAME_MAX} ký tự`);
    const old = findTagByName(name, tags);
    if (old) {
      wanted.add(old.id);
      if (!old.active && !plan.reactivate.includes(old.id)) plan.reactivate.push(old.id);
    } else if (!newNames.some((n) => sameName(n, name))) {
      newNames.push(name);
      plan.create.push({ name, text_color: DEFAULT_TAG_TEXT, bg_color: DEFAULT_TAG_BG, active: true });
    }
  }
  const active = (id: string) => tags.find((t) => t.id === id)?.active ?? false;
  plan.hide = draft.hideIds.filter((id, i, a) => a.indexOf(id) === i && active(id) && !wanted.has(id));
  plan.link = [...wanted].filter((id) => !current.includes(id));
  // Bỏ tag đang hiện mà chủ đã bỏ chọn; tag ẩn (hoặc vừa ẩn) mà món đang gắn thì giữ.
  plan.unlink = current.filter((id) => !wanted.has(id) && active(id) && !plan.hide.includes(id));
  return plan;
}
