// Tag món (SPEC 4.11): bảng `tags` như mọi bảng cài đặt — chủ ghi (qua module form dùng), tablet chỉ đọc,
// không xóa cứng, tên không trùng (không phân biệt hoa thường), có nhật ký; tablet nhận tag + tag_id trong danh mục.
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { planTags } from '@/domain/tags';
import type { Tag } from '@/domain/types';
import { applyTagsPlan, loadOwnerCatalog, saveSetting } from '@/owner/settings/api';
import { createSupabaseCatalogSource } from '@/pos';
import { anonClient, ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { SEED } from '../support/seed-ids';

let owner: SupabaseClient;
let tab: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  [owner, tab] = await Promise.all([ownerClient(), tabletClient(SEED.tablets.A)]);
});

const draft = (names: string[], hideIds: string[] = []) => ({ names, input: '', hideIds });
const tagIdsOf = async (productId: string) =>
  (await sql<{ tag_id: string }>('select tag_id from product_tags where product_id = $1 order by tag_id', [productId])).map((r) => r.tag_id);

describe('tags', () => {
  it('tablet đọc được tag + tag_id của món / combo trong danh mục', async () => {
    const cat = await createSupabaseCatalogSource(tab)(SEED.tablets.A);
    expect(cat.tags?.map((t) => t.name).sort()).toEqual(['Bán chạy', 'Mới']);
    expect(cat.products.find((p) => p.id === SEED.products.xoiGa)?.tag_id).toBe(SEED.tags.banChay);
    expect(cat.combos.find((c) => c.id === SEED.combos.xoiGaTrung)?.tag_id).toBe(SEED.tags.banChay);
    expect(cat.products.find((p) => p.id === SEED.products.xoiXeo)?.tag_id).toBeNull();
  });

  it('chủ tạo tag mới khi lưu món rồi gắn vào món (giữ tag cũ); món khác dùng lại tag đó; có nhật ký', async () => {
    const { xoiXeo, xoiPate } = SEED.products;
    let cat = await loadOwnerCatalog(owner);
    await applyTagsPlan(owner, xoiXeo, planTags(draft(['Mới', 'Cay']), [], cat.tags));
    const id = (await sql<{ id: string }>(`select id from tags where name = 'Cay'`))[0].id;
    expect(await tagIdsOf(xoiXeo)).toEqual([id, SEED.tags.moi].sort());

    cat = await loadOwnerCatalog(owner);
    await applyTagsPlan(owner, xoiPate, planTags(draft(['CAY']), [], cat.tags));
    expect(await tagIdsOf(xoiPate)).toEqual([id]);
    expect((await sql('select count(*)::int n from tags where lower(name) = $1', ['cay']))[0].n).toBe(1);

    const log = await sql(`select action from audit_log where entity = 'tags' and entity_id = $1 order by at`, [id]);
    expect(log.map((r) => r.action)).toEqual(['settings_create']);
  });

  it('bỏ chọn tag ⇒ xóa dòng product_tags; ẩn tag ⇒ active=false, món đang gắn vẫn giữ; gõ lại tên ⇒ hiện lại', async () => {
    const { xoiGa } = SEED.products;
    let cat = await loadOwnerCatalog(owner);
    const current = cat.products.find((p) => p.id === xoiGa)?.tag_ids ?? [];
    expect([...current].sort()).toEqual([SEED.tags.banChay, SEED.tags.moi].sort());

    await applyTagsPlan(owner, xoiGa, planTags(draft([], [SEED.tags.banChay]), current, cat.tags));
    expect(await tagIdsOf(xoiGa)).toEqual([SEED.tags.banChay]);
    expect((await sql('select active from tags where id = $1', [SEED.tags.banChay]))[0].active).toBe(false);

    cat = await loadOwnerCatalog(owner);
    await applyTagsPlan(owner, xoiGa, planTags(draft(['bán chạy']), [SEED.tags.banChay], cat.tags));
    expect(await tagIdsOf(xoiGa)).toEqual([SEED.tags.banChay]);
    expect((await sql('select active from tags where id = $1', [SEED.tags.banChay]))[0].active).toBe(true);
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
