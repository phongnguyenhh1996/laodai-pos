import { describe, expect, it } from 'vitest';
import { CatalogError } from './catalog';
import { DEFAULT_TAG_BG, DEFAULT_TAG_TEXT, findTagByName, planTags, savedTags, tagUsage, visibleTag, withTagIds, type TagsDraft } from './tags';
import type { Tag } from './types';

const HOT: Tag = { id: 't-hot', name: 'Bán chạy', text_color: '#ffffff', bg_color: '#fe4e10', active: true };
const NEW: Tag = { id: 't-new', name: 'Mới', text_color: '#ffffff', bg_color: '#fe4e10', active: true };
const OLD: Tag = { id: 't-old', name: 'Cay', text_color: '#111111', bg_color: '#fee2e2', active: false };
const TAGS = [HOT, NEW, OLD];
const draft = (names: string[], o: Partial<TagsDraft> = {}): TagsDraft => ({ names, input: '', hideIds: [], ...o });
const EMPTY = { create: [], reactivate: [], hide: [], link: [], unlink: [] };

describe('planTags', () => {
  it('không đổi gì ⇒ không ghi gì', () => {
    expect(planTags(draft(['Bán chạy', 'Mới']), ['t-hot', 't-new'], TAGS)).toEqual(EMPTY);
    expect(planTags(draft([], { input: '   ' }), [], TAGS)).toEqual(EMPTY);
  });

  it('chọn thêm / bỏ chọn tag đã lưu ⇒ thêm / bỏ dòng product_tags', () => {
    expect(planTags(draft(['Mới']), ['t-hot'], TAGS)).toEqual({ ...EMPTY, link: ['t-new'], unlink: ['t-hot'] });
  });

  it('tên mới (gọn khoảng trắng, trùng nhau chỉ tạo một) ⇒ tạo tag màu mặc định', () => {
    expect(planTags(draft(['  Chiên   mắm ', 'chiên mắm']), [], TAGS)).toEqual({
      ...EMPTY,
      create: [{ name: 'Chiên mắm', text_color: DEFAULT_TAG_TEXT, bg_color: DEFAULT_TAG_BG, active: true }],
    });
  });

  it('chữ còn trong ô "Thêm tag mới" cũng được gắn; trùng tên đã lưu (khác hoa thường) ⇒ dùng lại', () => {
    expect(planTags(draft([], { input: 'BÁN CHẠY' }), [], TAGS)).toEqual({ ...EMPTY, link: ['t-hot'] });
  });

  it('gõ lại tên tag đã ẩn ⇒ hiện lại tag đó và gắn', () => {
    expect(planTags(draft(['cay']), [], TAGS)).toEqual({ ...EMPTY, reactivate: ['t-old'], link: ['t-old'] });
  });

  it('tag đã ẩn mà món đang gắn ⇒ giữ dòng (không bỏ)', () => {
    expect(planTags(draft([]), ['t-old'], TAGS)).toEqual(EMPTY);
  });

  it('ẩn tag ⇒ active=false, món đang gắn vẫn giữ; ẩn rồi gõ lại tên ⇒ không ẩn', () => {
    expect(planTags(draft(['Mới'], { hideIds: ['t-hot', 't-hot'] }), ['t-hot'], TAGS)).toEqual({ ...EMPTY, hide: ['t-hot'], link: ['t-new'] });
    expect(planTags(draft(['Bán chạy'], { hideIds: ['t-hot'] }), [], TAGS)).toEqual({ ...EMPTY, link: ['t-hot'] });
    expect(planTags(draft([], { hideIds: ['t-old'] }), [], TAGS)).toEqual(EMPTY);
  });

  it('từ chối tên quá 16 ký tự', () => {
    expect(() => planTags(draft(['12345678901234567']), [], TAGS)).toThrow(CatalogError);
    expect(() => planTags(draft([], { input: '12345678901234567' }), [], TAGS)).toThrow('tối đa 16');
    expect(planTags(draft(['1234567890123456']), [], TAGS).create).toHaveLength(1);
  });
});

describe('tag hiện / gợi ý', () => {
  it('visibleTag: thiếu, không tìm thấy, đã ẩn ⇒ null', () => {
    expect(visibleTag('t-hot', TAGS)).toBe(HOT);
    expect(visibleTag('t-old', TAGS)).toBeNull();
    expect(visibleTag('t-x', TAGS)).toBeNull();
    expect(visibleTag(null, TAGS)).toBeNull();
    expect(visibleTag('t-hot', undefined)).toBeNull();
  });

  it('savedTags bỏ tag ẩn, xếp theo tên', () => {
    expect(savedTags([NEW, OLD, HOT]).map((t) => t.id)).toEqual(['t-hot', 't-new']);
  });

  it('findTagByName không phân biệt hoa thường, tên trống ⇒ không có', () => {
    expect(findTagByName(' bán CHẠY ', TAGS)).toBe(HOT);
    expect(findTagByName('', TAGS)).toBeUndefined();
  });

  it('tagUsage đếm số món gắn tag (theo tag_ids)', () => {
    expect(tagUsage('t-hot', [{ tag_ids: ['t-new', 't-hot'] }, { tag_ids: [] }, {}, { tag_ids: ['t-hot'] }])).toBe(2);
  });

  it('withTagIds gắn mọi tag của từng món từ product_tags; món không có dòng ⇒ [], giữ thứ tự và các trường khác', () => {
    const products = [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }];
    const links = [
      { product_id: 'p1', tag_id: 't-hot' },
      { product_id: 'p1', tag_id: 't-old' },
      { product_id: 'p-x', tag_id: 't-hot' },
    ];
    expect(withTagIds(products, links)).toEqual([
      { id: 'p1', name: 'A', tag_ids: ['t-hot', 't-old'] },
      { id: 'p2', name: 'B', tag_ids: [] },
    ]);
  });
});
