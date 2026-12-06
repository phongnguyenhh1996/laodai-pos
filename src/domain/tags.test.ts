import { describe, expect, it } from 'vitest';
import { CatalogError } from './catalog';
import { DEFAULT_TAG_BG, DEFAULT_TAG_TEXT, findTagByName, planTag, savedTags, tagUsage, visibleTag } from './tags';
import type { Tag } from './types';

const HOT: Tag = { id: 't-hot', name: 'Bán chạy', text_color: '#ffffff', bg_color: '#fe4e10', active: true };
const OLD: Tag = { id: 't-old', name: 'Cay', text_color: '#111111', bg_color: '#fee2e2', active: false };
const TAGS = [HOT, OLD];
const draft = (name: string, text_color = '#ffffff', bg_color = '#fe4e10') => ({ name, text_color, bg_color });

describe('planTag', () => {
  it('tên trống ⇒ không gắn tag', () => {
    expect(planTag(draft('   '), TAGS)).toEqual({ kind: 'none' });
  });

  it('tên mới ⇒ tạo tag (gọn khoảng trắng)', () => {
    expect(planTag(draft('  Món   mới '), TAGS)).toEqual({ kind: 'new', values: { name: 'Món mới', text_color: '#ffffff', bg_color: '#fe4e10', active: true } });
  });

  it('trùng tên tag đã lưu (khác hoa thường) ⇒ dùng lại; giữ nguyên thì không ghi gì', () => {
    expect(planTag(draft('Bán chạy'), TAGS)).toEqual({ kind: 'existing', id: 't-hot', update: null });
    expect(planTag(draft('BÁN CHẠY'), TAGS)).toEqual({
      kind: 'existing',
      id: 't-hot',
      update: { name: 'BÁN CHẠY', text_color: '#ffffff', bg_color: '#fe4e10', active: true },
    });
  });

  it('đổi màu tag đã lưu ⇒ ghi lại tag đó', () => {
    const plan = planTag(draft('Bán chạy', '#111111', '#FFFFFF'), TAGS);
    expect(plan).toEqual({ kind: 'existing', id: 't-hot', update: { name: 'Bán chạy', text_color: '#111111', bg_color: '#ffffff', active: true } });
  });

  it('gõ lại tên tag đã ẩn ⇒ hiện lại tag đó', () => {
    expect(planTag(draft('cay', '#111111', '#fee2e2'), TAGS)).toEqual({
      kind: 'existing',
      id: 't-old',
      update: { name: 'cay', text_color: '#111111', bg_color: '#fee2e2', active: true },
    });
  });

  it('từ chối tên quá 16 ký tự, màu sai, chữ trùng màu nền', () => {
    expect(() => planTag(draft('12345678901234567'), TAGS)).toThrow(CatalogError);
    expect(planTag(draft('1234567890123456'), TAGS).kind).toBe('new');
    expect(() => planTag(draft('Mới', 'red'), TAGS)).toThrow('Chọn màu');
    expect(() => planTag(draft('Mới', '#ffffff', '#ffffff'), TAGS)).toThrow('phải khác nhau');
  });

  it('màu mặc định của tag mới hợp lệ', () => {
    expect(planTag(draft('Mới', DEFAULT_TAG_TEXT, DEFAULT_TAG_BG), []).kind).toBe('new');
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
    const moi: Tag = { ...HOT, id: 't-moi', name: 'Mới' };
    expect(savedTags([moi, OLD, HOT]).map((t) => t.id)).toEqual(['t-hot', 't-moi']);
  });

  it('findTagByName không phân biệt hoa thường, tên trống ⇒ không có', () => {
    expect(findTagByName(' bán CHẠY ', TAGS)).toBe(HOT);
    expect(findTagByName('', TAGS)).toBeUndefined();
  });

  it('tagUsage đếm cả món lẫn combo', () => {
    expect(tagUsage('t-hot', [{ tag_id: 't-hot' }, { tag_id: null }, {}], [{ tag_id: 't-hot' }])).toBe(2);
  });
});
