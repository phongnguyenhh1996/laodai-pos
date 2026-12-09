// Nhiều tag mỗi món (docs/plans/menu-dang-dong.md, ticket 2): bảng nối `product_tags` — chủ thêm / bỏ, tablet chỉ đọc,
// có nhật ký; migration chép `products.tag_id` cũ sang; tablet và màn chủ nhận `tag_ids` của từng món trong danh mục.
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadOwnerCatalog } from '@/owner/settings/api';
import { createSupabaseCatalogSource } from '@/pos';
import { anonClient, ownerClient, resetDb, sql, tabletClient, withPg } from '../support/db';
import { SEED } from '../support/seed-ids';

let owner: SupabaseClient;
let tab: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  [owner, tab] = await Promise.all([ownerClient(), tabletClient(SEED.tablets.A)]);
});

const links = async () =>
  (await sql<{ product_id: string; tag_id: string }>('select product_id, tag_id from product_tags order by product_id, tag_id'));

describe('product_tags', () => {
  it('tablet và màn chủ nhận tag_ids của từng món (nhiều tag mỗi món; không tag ⇒ [])', async () => {
    const both = [SEED.tags.banChay, SEED.tags.moi].sort();
    const tabCat = await createSupabaseCatalogSource(tab)(SEED.tablets.A);
    // Quầy C bán menu Cơm gà (tablet chỉ đọc menu của quầy mình).
    const tabC = await createSupabaseCatalogSource(await tabletClient(SEED.tablets.C))(SEED.tablets.C);
    const ownCat = await loadOwnerCatalog(owner);
    for (const products of [[...tabCat.products, ...tabC.products], ownCat.products]) {
      const tagIds = (id: string) => [...(products.find((p) => p.id === id)?.tag_ids ?? ['thiếu'])].sort();
      expect(tagIds(SEED.products.xoiGa)).toEqual(both);
      expect(tagIds(SEED.products.comGa)).toEqual([SEED.tags.banChay]);
      expect(tagIds(SEED.products.xoiXeo)).toEqual([]);
    }
  });

  it('chủ thêm / bỏ tag của món; mỗi lần đều vào nhật ký với trước / sau', async () => {
    expect((await owner.from('product_tags').insert({ product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi })).error).toBeNull();
    const del = await owner.from('product_tags').delete().match({ product_id: SEED.products.xoiGa, tag_id: SEED.tags.moi }).select();
    expect(del.error).toBeNull();
    expect(del.data).toHaveLength(1);

    expect(await links()).toContainEqual({ product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi });
    expect(await links()).not.toContainEqual({ product_id: SEED.products.xoiGa, tag_id: SEED.tags.moi });

    const log = await sql(`select action, entity_id, before, after from audit_log where entity = 'product_tags' order by at, action`);
    expect(log).toEqual([
      { action: 'settings_create', entity_id: SEED.products.xoiXeo, before: null, after: { product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi } },
      { action: 'settings_delete', entity_id: SEED.products.xoiGa, before: { product_id: SEED.products.xoiGa, tag_id: SEED.tags.moi }, after: null },
    ]);
  });

  it('gắn trùng một tag hai lần bị từ chối (khóa chính hai cột)', async () => {
    const dup = await owner.from('product_tags').insert({ product_id: SEED.products.xoiGa, tag_id: SEED.tags.banChay });
    expect(dup.error?.code).toBe('23505');
  });

  it('tablet và anon không thêm / bỏ được; anon không đọc được', async () => {
    const before = await links();
    for (const c of [tab, anonClient()]) {
      const ins = await c.from('product_tags').insert({ product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi }).select();
      expect(ins.error !== null || (ins.data ?? []).length === 0).toBe(true);
      const del = await c.from('product_tags').delete().eq('product_id', SEED.products.xoiGa).select();
      expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    }
    expect(await links()).toEqual(before);
    const anonRead = await anonClient().from('product_tags').select('product_id');
    expect(anonRead.error !== null || (anonRead.data ?? []).length === 0).toBe(true);
  });

  it('thêm / bỏ tag ⇒ nhịp catalog để tablet tải lại danh mục', async () => {
    const pulse = async () => Number((await sql(`select coalesce(max(rev), 0) n from live_pulse where key = 'catalog'`))[0].n);
    const n0 = await pulse();
    await owner.from('product_tags').insert({ product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi });
    const n1 = await pulse();
    expect(n1).toBeGreaterThan(n0);
    await owner.from('product_tags').delete().match({ product_id: SEED.products.xoiXeo, tag_id: SEED.tags.moi });
    expect(await pulse()).toBeGreaterThan(n1);
  });

  it('migration chép products.tag_id cũ sang product_tags (bỏ món không tag)', async () => {
    const migration = readFileSync(
      fileURLToPath(new URL('../../supabase/migrations/20261208000001_product_tags.sql', import.meta.url)),
      'utf8',
    );
    const copy = /insert into public\.product_tags[^;]*;/.exec(migration)?.[0];
    expect(copy).toBeDefined();

    await withPg(async (c) => {
      await c.query('truncate public.product_tags');
      await c.query('update public.products set tag_id = null');
      await c.query('update public.products set tag_id = $1 where id = $2', [SEED.tags.moi, SEED.products.xoiPate]);
      await c.query('update public.products set tag_id = $1 where id = $2', [SEED.tags.banChay, SEED.products.comDui]);
      // Lúc migration chạy chưa có trigger nhật ký; ở đây tắt tạm để chạy lại đúng câu lệnh chép.
      await c.query('alter table public.product_tags disable trigger audit_settings');
      await c.query(copy!);
      await c.query('alter table public.product_tags enable trigger audit_settings');
    });

    expect(await links()).toEqual(
      [
        { product_id: SEED.products.xoiPate, tag_id: SEED.tags.moi },
        { product_id: SEED.products.comDui, tag_id: SEED.tags.banChay },
      ].sort((a, b) => a.product_id.localeCompare(b.product_id)),
    );
  });
});
