import { describe, expect, it } from 'vitest';
import { CatalogError } from '@/domain/catalog';
import type { TabletProfile } from '@/domain/types';
import type { OwnerCatalog } from './api';
import { ENTITIES } from './entities';

// ADR 0009: chỉ còn Quầy — form quầy chọn đúng 1 menu + loại đơn mặc định; không còn trang "Điểm bán".

const XOI = { id: 'm-xoi', name: 'Xôi' };
const COM = { id: 'm-com', name: 'Cơm gà' };
const PROFILE: TabletProfile = {
  id: 'tab-a', name: 'Lão Đại Quán', menu_id: COM.id, default_dine_type: 'dinein', default_boxes: 0, default_plates: 60, default_cans: 0, default_float: 500_000,
  count_items: ['cash', 'plates'],
};
const cat: OwnerCatalog = { menus: [COM, XOI], products: [], toppings: [], combos: [], tags: [], staff: [], staffDetails: [], profiles: [PROFILE], tables: [] };
const profiles = ENTITIES.find((e) => e.key === 'profiles')!;

describe('cài đặt quầy (ADR 0009)', () => {
  it('không còn mục "Điểm bán"', () => {
    expect(ENTITIES.map((e) => e.key)).not.toContain('points');
    expect(JSON.stringify(profiles.fields.map((f) => [f.key, f.label, f.section]))).not.toMatch(/điểm bán|point/i);
  });

  it('form có Menu (chọn 1) và Loại đơn mặc định trong thẻ "Bán hàng"', () => {
    const menu = profiles.fields.find((f) => f.key === 'menu_id')!;
    expect(menu).toMatchObject({ kind: 'select', section: 'Bán hàng', half: true });
    expect(menu.options!({}, cat)).toEqual([
      { value: COM.id, label: 'Cơm gà' },
      { value: XOI.id, label: 'Xôi' },
    ]);
    expect(profiles.fields.find((f) => f.key === 'default_dine_type')!.options!({}, cat).map((o) => o.label)).toEqual(['Mang về', 'Tại chỗ']);
  });

  it('đọc / ghi menu + loại đơn mặc định; quầy mới mặc định menu đầu, Mang về', () => {
    const form = profiles.toForm(PROFILE, cat);
    expect(form).toMatchObject({ menu_id: COM.id, default_dine_type: 'dinein' });
    expect(profiles.fromForm({ ...form, menu_id: XOI.id, default_dine_type: 'takeaway' }, cat, PROFILE.id)).toMatchObject({
      menu_id: XOI.id,
      default_dine_type: 'takeaway',
    });
    expect(profiles.fromForm(form, cat, PROFILE.id)).not.toHaveProperty('point_ids');
    expect(profiles.toForm(null, cat)).toMatchObject({ menu_id: COM.id, default_dine_type: 'takeaway' });
  });

  it('menu không có thật ⇒ lỗi', () => {
    const form = profiles.toForm(PROFILE, cat);
    expect(() => profiles.fromForm({ ...form, menu_id: 'nope' }, cat, PROFILE.id)).toThrow(CatalogError);
  });

  it('dòng tóm tắt quầy và menu ghi menu / quầy dùng nó', () => {
    expect(profiles.summary(PROFILE, cat)).toMatch(/^Menu Cơm gà · đầu ca/);
    const menus = ENTITIES.find((e) => e.key === 'menus')!;
    expect(menus.summary(COM, cat)).toBe('0 món · dùng ở Lão Đại Quán');
    expect(menus.summary(XOI, cat)).toBe('0 món');
  });
});
