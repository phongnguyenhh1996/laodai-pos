// Lọc thực đơn ở màn bán (docs/plans/menu-dang-dong.md): nhóm = tag món, chip giá tự sinh từ giá các món trong nhóm.
// Thuần: nhận danh sách món đang bán (đã xếp bán chạy) + tag + số bán, không đụng React / Supabase.
import type { SalesRank } from './pricing';
import type { Money, Product, Tag } from './types';

/** Một nhóm ở cột nhóm: tag + số món đang bán gắn tag đó. */
export interface MenuGroup {
  tag: Tag;
  count: number;
}

type Tagged = Pick<Product, 'id' | 'tag_ids'>;

/**
 * Nhóm hiện được: tag đang hiện (`active`) còn ít nhất một món trong `products` (món hết vẫn tính).
 * Thứ tự bán chạy: tổng số phần 30 ngày của các món gắn tag; bằng nhau ⇒ theo tên.
 */
export function menuGroups(products: readonly Tagged[], tags: readonly Tag[] | undefined, rank: SalesRank = () => 0): MenuGroup[] {
  return (tags ?? [])
    .filter((t) => t.active)
    .map((tag) => {
      const items = products.filter((p) => p.tag_ids?.includes(tag.id));
      return { tag, count: items.length, sold: items.reduce((s, p) => s + rank(p.id), 0) };
    })
    .filter((g) => g.count > 0)
    .sort((a, b) => b.sold - a.sold || a.tag.name.localeCompare(b.tag.name, 'vi'))
    .map(({ tag, count }) => ({ tag, count }));
}

/** Món của nhóm (`null` = "Tất cả"), giữ thứ tự. */
export function productsInGroup<P extends Tagged>(products: readonly P[], groupId: string | null): P[] {
  return groupId === null ? [...products] : products.filter((p) => p.tag_ids?.includes(groupId));
}

/** Các mức giá khác nhau, tăng dần (chip giá). */
export function priceLevels(products: readonly Pick<Product, 'price'>[]): Money[] {
  return [...new Set(products.map((p) => p.price))].sort((a, b) => a - b);
}

/** Nhãn chip giá: 35.000 ⇒ "35k", 2.500 ⇒ "2,5k"; dưới 1.000 ⇒ số nguyên. */
export function priceChipLabel(price: Money): string {
  if (price < 1000) return String(price);
  return `${(price / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 })}k`;
}

/** Bộ lọc đang chọn: nhóm (`null` = Tất cả) + chip giá (`null` = không lọc giá). */
export interface MenuFilter {
  groupId: string | null;
  price: Money | null;
}

export interface FilteredMenu<P> {
  /** Nhóm đang chọn sau khi chuẩn hóa (nhóm không còn hiện ⇒ Tất cả). */
  groupId: string | null;
  /** Chip giá đang chọn sau khi chuẩn hóa (không còn trong nhóm / nhóm chỉ một giá ⇒ null). */
  price: Money | null;
  /** Mức giá của nhóm; ít hơn 2 ⇒ rỗng (ẩn hàng chip). */
  prices: Money[];
  products: P[];
}

/** Lọc món theo nhóm + chip giá. Lựa chọn không còn hợp lệ (tag bị ẩn, món đổi giá) thì tự bỏ. */
export function filterMenu<P extends Tagged & Pick<Product, 'price'>>(products: readonly P[], groups: readonly MenuGroup[], filter: MenuFilter): FilteredMenu<P> {
  const groupId = filter.groupId !== null && groups.some((g) => g.tag.id === filter.groupId) ? filter.groupId : null;
  const inGroup = productsInGroup(products, groupId);
  const levels = priceLevels(inGroup);
  const prices = levels.length > 1 ? levels : [];
  const price = filter.price !== null && prices.includes(filter.price) ? filter.price : null;
  return { groupId, price, prices, products: price === null ? inGroup : inGroup.filter((p) => p.price === price) };
}
