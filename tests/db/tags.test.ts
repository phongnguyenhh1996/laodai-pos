// Tag món (docs/plans/tag-mon.md): bảng `tags` như mọi bảng cài đặt — chủ ghi (qua module form dùng), tablet chỉ đọc,
// không xóa cứng, tên không trùng (không phân biệt hoa thường), có nhật ký; tablet nhận tag + tag_id trong danh mục.
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { planTag } from '@/domain/tags';
import type { Tag } from '@/domain/types';
import { applyTagPlan, loadOwnerCatalog, saveSetting } from '@/owner/settings/api';
import { createSupabaseCatalogSource } from '@/pos';
import { anonClient, ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { SEED } from '../support/seed-ids';

let owner: SupabaseClient;
let tab: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  [owner, tab] = await Promise.all([ownerClient(), tabletClient(SEED.tablets.A)]);
});

const draft = (name: string, text_color = '#ffffff', bg_color = '#2563eb') => ({ name, text_color, bg_color });

describe('tags', () => {
  it('tablet đọc được tag + tag_id của món / combo trong danh mục', async () => {
    const cat = await createSupabaseCatalogSource(tab)(SEED.tablets.A);
    expect(cat.tags?.map((t) => t.name).sort()).toEqual(['Bán chạy', 'Mới']);
    expect(cat.products.find((p) => p.id === SEED.products.xoiGa)?.tag_id).toBe(SEED.tags.banChay);
    expect(cat.combos.find((c) => c.id === SEED.combos.xoiGaTrung)?.tag_id).toBe(SEED.tags.banChay);
    expect(cat.products.find((p) => p.id === SEED.products.xoiXeo)?.tag_id).toBeNull();
  });

  it('chủ tạo tag mới khi lưu món rồi gắn vào món; món khác dùng lại tag đó; có nhật ký', async () => {
    let cat = await loadOwnerCatalog(owner);
    const id = await applyTagPlan(owner, planTag(draft('Cay'), cat.tags));
    await saveSetting(owner, 'products', SEED.products.xoiXeo, { tag_id: id });

    cat = await loadOwnerCatalog(owner);
    const plan = planTag(draft('CAY'), cat.tags);
    expect(plan).toMatchObject({ kind: 'existing', id });
    expect(await applyTagPlan(owner, plan)).toBe(id);
    expect((await sql('select count(*)::int n from tags where lower(name) = $1', ['cay']))[0].n).toBe(1);

    const log = await sql(`select action from audit_log where entity = 'tags' and entity_id = $1 order by at`, [id]);
    expect(log.map((r) => r.action)).toEqual(['settings_create', 'settings_update']);
  });

  it('tên trùng (khác hoa thường), tên quá dài, màu sai bị từ chối', async () => {
    await expect(saveSetting(owner, 'tags', null, { name: 'bán CHẠY', text_color: '#ffffff', bg_color: '#111111' })).rejects.toThrow(/đã có/);
    await expect(saveSetting(owner, 'tags', null, { name: '12345678901234567', text_color: '#ffffff', bg_color: '#111111' })).rejects.toThrow();
    await expect(saveSetting(owner, 'tags', null, { name: 'Đỏ', text_color: 'red', bg_color: '#111111' })).rejects.toThrow();
  });

  it('tablet và anon không tạo / sửa được tag; không ai xóa cứng được (kể cả chủ)', async () => {
    for (const c of [tab, anonClient()]) {
      const ins = await c.from('tags').insert({ name: 'x', text_color: '#ffffff', bg_color: '#111111' }).select();
      expect(ins.error !== null || (ins.data ?? []).length === 0).toBe(true);
      const upd = await c.from('tags').update({ name: 'x' }).eq('id', SEED.tags.banChay).select();
      expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    }
    const del = await owner.from('tags').delete().eq('id', SEED.tags.moi);
    expect(del.error).not.toBeNull();
    const rows = await sql<Tag>('select * from tags order by name');
    expect(rows.map((r) => r.name)).toEqual(['Bán chạy', 'Mới']);
  });

  it('ẩn tag = active=false; tablet vẫn đọc được để biết không hiện', async () => {
    await saveSetting(owner, 'tags', SEED.tags.banChay, { active: false });
    const cat = await createSupabaseCatalogSource(tab)(SEED.tablets.A);
    expect(cat.tags?.find((t) => t.id === SEED.tags.banChay)?.active).toBe(false);
  });
});
