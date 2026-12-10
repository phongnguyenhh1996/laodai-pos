// Bàn theo quầy (docs/plans/cot-don-ban.md ticket 2, ADR 0010): tablet chỉ đọc bàn của quầy mình, chỉ chủ ghi,
// mỗi quầy có sẵn 12 bàn "1"–"12", không ẩn được bàn cuối cùng, có nhật ký + nhịp catalog.
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadOwnerCatalog, saveSetting } from '@/owner/settings/api';
import { createSupabaseCatalogSource } from '@/pos';
import { anonClient, ownerClient, resetDb, sql, tabletClient, withPg } from '../support/db';
import { SEED } from '../support/seed-ids';

let owner: SupabaseClient;
let tab: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  [owner, tab] = await Promise.all([ownerClient(), tabletClient(SEED.tablets.A)]);
});

const TWELVE = Array.from({ length: 12 }, (_, i) => String(i + 1));

const tablesOf = async (profile: string) =>
  sql<{ id: string; name: string; sort: number; active: boolean }>(
    'select id, name, sort, active from tables where tablet_profile_id = $1 order by sort',
    [profile],
  );

const pulse = async () => Number((await sql(`select coalesce(max(rev), 0) n from live_pulse where key = 'catalog'`))[0].n);

describe('tables', () => {
  it('mỗi quầy seed có 12 bàn "1"–"12" theo thứ tự, đang dùng', async () => {
    for (const p of Object.values(SEED.tablets)) {
      const rows = await tablesOf(p);
      expect(rows.map((r) => r.name)).toEqual(TWELVE);
      expect(rows.map((r) => r.sort)).toEqual(TWELVE.map(Number));
      expect(rows.every((r) => r.active)).toBe(true);
    }
  });

  it('tablet chỉ đọc bàn của quầy mình (danh mục tablet); màn chủ đọc bàn của mọi quầy', async () => {
    const cat = await createSupabaseCatalogSource(tab)(SEED.tablets.A);
    expect(cat.tables?.map((t) => t.name)).toEqual(TWELVE);
    expect(new Set(cat.tables?.map((t) => t.tablet_profile_id))).toEqual(new Set([SEED.tablets.A]));

    const direct = await tab.from('tables').select('id').eq('tablet_profile_id', SEED.tablets.B);
    expect(direct.data).toEqual([]);

    const own = await loadOwnerCatalog(owner);
    expect(own.tables).toHaveLength(36);
  });

  it('tablet và anon không thêm / sửa được bàn; anon không đọc được', async () => {
    const [first] = await tablesOf(SEED.tablets.A);
    for (const c of [tab, anonClient()]) {
      const ins = await c.from('tables').insert({ tablet_profile_id: SEED.tablets.A, name: '13', sort: 13 }).select();
      expect(ins.error !== null || (ins.data ?? []).length === 0).toBe(true);
      const upd = await c.from('tables').update({ name: 'VIP' }).eq('id', first.id).select();
      expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    }
    expect((await tablesOf(SEED.tablets.A)).map((r) => r.name)).toEqual(TWELVE);
    const anonRead = await anonClient().from('tables').select('id');
    expect(anonRead.error !== null || (anonRead.data ?? []).length === 0).toBe(true);
  });

  it('chủ thêm / đổi tên / ẩn bàn; mỗi lần vào nhật ký với trước / sau, kèm nhịp catalog', async () => {
    const [first] = await tablesOf(SEED.tablets.A);
    const n0 = await pulse();
    const id = await saveSetting(owner, 'tables', null, { tablet_profile_id: SEED.tablets.A, name: '13', sort: 13 });
    const n1 = await pulse();
    expect(n1).toBeGreaterThan(n0);
    await saveSetting(owner, 'tables', first.id, { name: 'VIP' });
    await saveSetting(owner, 'tables', id, { active: false });
    expect(await pulse()).toBeGreaterThan(n1);

    const log = await sql<{ action: string; entity_id: string; before: { name: string; active: boolean } | null; after: { name: string; active: boolean } }>(
      `select action, entity_id, before, after from audit_log where entity = 'tables' and entity_id = any($1) order by at, action`,
      [[first.id, id]],
    );
    expect(log.map((r) => [r.action, r.entity_id, r.before?.name ?? null, r.after.name, r.after.active])).toEqual([
      ['settings_create', id, null, '13', true],
      ['settings_update', first.id, '1', 'VIP', true],
      ['settings_update', id, '13', '13', false],
    ]);
  });

  it('tên bàn không trùng trong quầy (không phân biệt hoa thường), chỉ xét bàn đang dùng; khác quầy thì được trùng', async () => {
    const dup = await owner.from('tables').insert({ tablet_profile_id: SEED.tablets.A, name: '3', sort: 99 });
    expect(dup.error?.code).toBe('23505');
    const [, second] = await tablesOf(SEED.tablets.A);
    await saveSetting(owner, 'tables', second.id, { name: 'Vip' });
    await expect(saveSetting(owner, 'tables', null, { tablet_profile_id: SEED.tablets.A, name: 'VIP', sort: 99 })).rejects.toThrow('Tên này đã có');

    // Ẩn bàn "Vip" ⇒ tên được dùng lại.
    await saveSetting(owner, 'tables', second.id, { active: false });
    expect(await saveSetting(owner, 'tables', null, { tablet_profile_id: SEED.tablets.A, name: 'VIP', sort: 99 })).toBeTruthy();
  });

  it('tên bàn 1–10 ký tự, không có khoảng trắng đầu / cuối', async () => {
    for (const name of ['', ' 1', '12345678901']) {
      const r = await owner.from('tables').insert({ tablet_profile_id: SEED.tablets.A, name, sort: 99 });
      expect(r.error?.code).toBe('23514');
    }
  });

  it('không ẩn được bàn đang dùng cuối cùng của quầy; không chuyển bàn sang quầy khác', async () => {
    const rows = await tablesOf(SEED.tablets.A);
    for (const r of rows.slice(1)) await saveSetting(owner, 'tables', r.id, { active: false });
    await expect(saveSetting(owner, 'tables', rows[0].id, { active: false })).rejects.toThrow('Quầy cần ít nhất 1 bàn');
    expect((await tablesOf(SEED.tablets.A)).filter((r) => r.active).map((r) => r.name)).toEqual(['1']);

    // Hiện lại một bàn ⇒ ẩn được bàn kia.
    await saveSetting(owner, 'tables', rows[5].id, { active: true });
    await saveSetting(owner, 'tables', rows[0].id, { active: false });

    const move = await owner.from('tables').update({ tablet_profile_id: SEED.tablets.B }).eq('id', rows[5].id);
    expect(move.error).not.toBeNull();
  });

  it('không xóa cứng được bàn', async () => {
    const [first] = await tablesOf(SEED.tablets.A);
    const del = await owner.from('tables').delete().eq('id', first.id).select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    await expect(withPg((c) => c.query('delete from public.tables where id = $1', [first.id]))).rejects.toThrow('Không được xóa cứng');
  });

  it('quầy mới tạo tự có 12 bàn "1"–"12", có nhật ký', async () => {
    const profile = await saveSetting(owner, 'tablet_profiles', null, {
      name: 'Tablet D', menu_id: SEED.menus.com, default_dine_type: 'dinein', default_boxes: 50, default_plates: 0, default_float: 200000,
    });
    expect((await tablesOf(profile)).map((r) => r.name)).toEqual(TWELVE);
    const log = await sql(
      `select count(*)::int n from audit_log a join tables t on t.id = a.entity_id
        where a.entity = 'tables' and a.action = 'settings_create' and t.tablet_profile_id = $1`,
      [profile],
    );
    expect(log[0].n).toBe(12);
  });

  it('migration tạo 12 bàn cho mọi quầy đang có', async () => {
    const migration = readFileSync(
      fileURLToPath(new URL('../../supabase/migrations/20261210000001_tables.sql', import.meta.url)),
      'utf8',
    );
    const seed = /insert into public\.tables[^;]*cross join[^;]*;/.exec(migration)?.[0];
    expect(seed).toBeDefined();

    await withPg(async (c) => {
      await c.query('truncate public.tables');
      // Lúc migration chạy chưa có trigger nhật ký; ở đây tắt tạm để chạy lại đúng câu lệnh tạo bàn.
      await c.query('alter table public.tables disable trigger audit_settings');
      await c.query(seed!);
      await c.query('alter table public.tables enable trigger audit_settings');
    });

    for (const p of Object.values(SEED.tablets)) expect((await tablesOf(p)).map((r) => r.name)).toEqual(TWELVE);
  });
});
