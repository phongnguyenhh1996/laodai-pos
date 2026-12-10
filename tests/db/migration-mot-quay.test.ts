// Migration 20261209000001 (ADR 0009): khối xóa dữ liệu xôi (quầy …302, menu Xôi …101 + menu Nước) phải dừng
// khi còn dữ liệu bán hàng trỏ tới. Chạy lại đúng khối SQL đó trên seed, trong transaction rồi ROLLBACK.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb, withPg } from '../support/db';
import { SEED } from '../support/seed-ids';

const MIGRATION = readFileSync(
  fileURLToPath(new URL('../../supabase/migrations/20261209000001_mot_khai_niem_quay.sql', import.meta.url)),
  'utf8',
);
const start = MIGRATION.indexOf('do $$', MIGRATION.indexOf('xóa dữ liệu xôi'));
const PURGE = MIGRATION.slice(start, MIGRATION.indexOf('end $$;', start) + 'end $$;'.length);

/** Chạy `setup` rồi khối xóa trong một transaction; luôn ROLLBACK. Trả lỗi (nếu có) + `check` sau khi xóa. */
async function purge<T>(setup: string, check: (c: pg.Client) => Promise<T>): Promise<{ error: string | null; after: T | null }> {
  return withPg(async (c) => {
    await c.query('begin');
    try {
      // Migration này chạy trước khi có bảng `tables` (20261210000001): bỏ bàn để dựng lại đúng lúc đó.
      await c.query('truncate public.tables');
      if (setup) await c.query(setup);
      await c.query(PURGE);
      return { error: null, after: await check(c) };
    } catch (e) {
      return { error: (e as Error).message, after: null };
    } finally {
      await c.query('rollback');
    }
  });
}

const count = async (c: pg.Client, q: string, p: unknown[] = []) => Number((await c.query(q, p)).rows[0].n);
const A = SEED.tablets.A;
const B = SEED.tablets.B;
// Như production: quầy A bán Cơm gà; quầy B (…302) chỉ có nhật ký đăng nhập.
const LIKE_PROD = `
  update tablet_profiles set menu_id = '${SEED.menus.com}' where id = '${A}';
  insert into audit_log (actor_kind, action, entity, tablet_profile_id) values
    ('owner', 'tablet_login', 'tablet_profile', '${B}'), ('owner', 'owner_mode', 'tablet_profile', '${B}');`;
const SHIFT_B = `insert into shifts (id, tablet_profile_id, staff_id, opened_at, open_boxes, open_plates, open_float)
  values ('00000000-0000-4000-8000-0000000000b1', '${B}', '${SEED.staff.Mai}', now(), 0, 0, 0);`;

beforeEach(async () => {
  await resetDb();
});

describe('migration một khái niệm quầy: xóa dữ liệu xôi', () => {
  it('như production: xóa quầy …302 + nhật ký đăng nhập, menu Xôi cùng món / topping / combo / tag', async () => {
    const r = await purge(LIKE_PROD, async (c) => ({
      profiles: (await c.query('select id from tablet_profiles order by id')).rows.map((x) => x.id),
      menus: (await c.query('select id from menus')).rows.map((x) => x.id),
      xoiProducts: await count(c, 'select count(*) n from products where menu_id = $1', [SEED.menus.xoi]),
      audit: await count(c, 'select count(*) n from audit_log where tablet_profile_id = $1', [B]),
      forbid: await count(c, `select count(*) n from pg_trigger where tgname = 'forbid_delete' and tgenabled = 'D'`),
    }));
    expect(r.error).toBeNull();
    expect(r.after).toEqual({ profiles: [A, SEED.tablets.C], menus: [SEED.menus.com], xoiProducts: 0, audit: 0, forbid: 0 });
  });

  it('dừng khi quầy cần xóa còn ca', async () => {
    expect((await purge(LIKE_PROD + SHIFT_B, async () => null)).error).toMatch(/Quầy cần xóa còn/);
  });

  it('dừng khi quầy cần xóa còn nhật ký bán hàng (không phải đăng nhập / chế độ chủ)', async () => {
    const setup = `${LIKE_PROD}
      insert into audit_log (actor_kind, action, entity, tablet_profile_id) values ('staff', 'order_create', 'order', '${B}');`;
    expect((await purge(setup, async () => null)).error).toMatch(/Quầy cần xóa còn/);
  });

  it('dừng khi món của menu cần xóa đã được bán', async () => {
    const setup = `${LIKE_PROD}
      update tablet_profiles set menu_id = '${SEED.menus.xoi}' where id = '${SEED.tablets.C}';`;
    // Menu Xôi còn được quầy khác (C) dùng ⇒ dừng.
    expect((await purge(setup, async () => null)).error).toMatch(/đang được quầy khác dùng/);
    const sold = `${LIKE_PROD}
      insert into shifts (id, tablet_profile_id, staff_id, opened_at, open_boxes, open_plates, open_float)
        values ('00000000-0000-4000-8000-0000000000a1', '${A}', '${SEED.staff.Lan}', now(), 0, 0, 0);
      insert into orders (id, device_seq, tablet_profile_id, code, dine_type, status, opened_shift_id, created_at, total)
        values ('00000000-0000-4000-8000-0000000000a2', 1, '${A}', 'AAA', 'takeaway', 'open', '00000000-0000-4000-8000-0000000000a1', now(), 25000);
      insert into order_items (id, order_id, product_id, name_snap, unit_price_snap, qty)
        values ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a2', '${SEED.products.xoiGa}', 'Xôi gà', 25000, 1);`;
    expect((await purge(sold, async () => null)).error).toMatch(/còn món đã bán/);
  });

  it('seed (quầy A bán Xôi): dừng, không xóa gì', async () => {
    expect((await purge('', async () => null)).error).toMatch(/đang được quầy khác dùng/);
  });
});
