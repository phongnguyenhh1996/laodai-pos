import { describe, expect, it } from 'vitest';
import { filterMenu, menuGroups, priceChipLabel, priceLevels, productsInGroup } from './menuFilter';
import type { Tag } from './types';

const tag = (id: string, name: string, active = true): Tag => ({ id, name, text_color: '#ffffff', bg_color: '#fe4e10', active });
const CM = tag('cm', 'Chiên mắm');
const XM = tag('xm', 'Xối mỡ');
const NUOC = tag('nuoc', 'Nước');
const AN = tag('an', 'Ăn kèm');
const CU = tag('cu', 'Cũ', false);
const TAGS = [NUOC, XM, CM, AN, CU];

const P = [
  { id: 'cm-canh', price: 35000, tag_ids: ['cm'] },
  { id: 'cm-dui', price: 40000, tag_ids: ['cm', 'cu'] },
  { id: 'cm-uc', price: 35000, tag_ids: ['cm'] },
  { id: 'xm-canh', price: 35000, tag_ids: ['xm'] },
  { id: 'tra-da', price: 5000, tag_ids: ['nuoc'] },
  { id: 'khong-tag', price: 20000, tag_ids: [] },
  { id: 'cu-chua-doc', price: 10000 },
];
const SOLD: Record<string, number> = { 'cm-canh': 10, 'xm-canh': 30, 'tra-da': 3, 'cm-dui': 1 };
const rank = (id: string) => SOLD[id] ?? 0;

describe('menuGroups', () => {
  it('chỉ tag đang hiện còn món; xếp theo tổng bán 30 ngày, bằng nhau ⇒ theo tên', () => {
    expect(menuGroups(P, TAGS, rank).map((g) => [g.tag.id, g.count])).toEqual([
      ['xm', 1],
      ['cm', 3],
      ['nuoc', 1],
    ]);
    // không có số bán ⇒ theo tên (tiếng Việt)
    expect(menuGroups(P, TAGS).map((g) => g.tag.name)).toEqual(['Chiên mắm', 'Nước', 'Xối mỡ']);
  });

  it('chưa có tag / tag không còn món ⇒ không có nhóm', () => {
    expect(menuGroups(P, undefined)).toEqual([]);
    expect(menuGroups([], TAGS)).toEqual([]);
  });
});

describe('productsInGroup', () => {
  it('Tất cả ⇒ mọi món; nhóm ⇒ món gắn tag, giữ thứ tự', () => {
    expect(productsInGroup(P, null)).toHaveLength(P.length);
    expect(productsInGroup(P, 'cm').map((p) => p.id)).toEqual(['cm-canh', 'cm-dui', 'cm-uc']);
  });
});

describe('chip giá', () => {
  it('mức giá khác nhau, tăng dần', () => {
    expect(priceLevels(productsInGroup(P, 'cm'))).toEqual([35000, 40000]);
  });

  it('nhãn: nghìn ⇒ "k"', () => {
    expect(priceChipLabel(35000)).toBe('35k');
    expect(priceChipLabel(2500)).toBe('2,5k');
    expect(priceChipLabel(120000)).toBe('120k');
    expect(priceChipLabel(500)).toBe('500');
  });
});

describe('filterMenu', () => {
  const groups = menuGroups(P, TAGS, rank);

  it('Tất cả, không chip: mọi món, có chip giá của cả thực đơn', () => {
    const r = filterMenu(P, groups, { groupId: null, price: null });
    expect(r.products).toHaveLength(P.length);
    expect(r.prices).toEqual([5000, 10000, 20000, 35000, 40000]);
  });

  it('nhóm + chip giá: lọc cả hai', () => {
    const r = filterMenu(P, groups, { groupId: 'cm', price: 35000 });
    expect(r).toMatchObject({ groupId: 'cm', price: 35000, prices: [35000, 40000] });
    expect(r.products.map((p) => p.id)).toEqual(['cm-canh', 'cm-uc']);
  });

  it('nhóm chỉ một mức giá ⇒ không có chip, bỏ lọc giá', () => {
    const r = filterMenu(P, groups, { groupId: 'xm', price: 35000 });
    expect(r).toMatchObject({ prices: [], price: null });
    expect(r.products.map((p) => p.id)).toEqual(['xm-canh']);
  });

  it('giá không có trong nhóm ⇒ bỏ lọc giá', () => {
    expect(filterMenu(P, groups, { groupId: 'cm', price: 5000 })).toMatchObject({ price: null, products: expect.arrayContaining([expect.objectContaining({ id: 'cm-dui' })]) });
  });

  it('nhóm không còn hiện (tag ẩn / hết món) ⇒ về Tất cả', () => {
    const r = filterMenu(P, groups, { groupId: 'cu', price: null });
    expect(r.groupId).toBeNull();
    expect(r.products).toHaveLength(P.length);
  });
});
