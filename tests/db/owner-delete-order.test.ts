import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

// Chủ xóa đơn ở màn chi tiết đơn (owner_delete_order). Xôi gà = 25.000.

let tab: SupabaseClient;
let owner: SupabaseClient;
let sim: TabletSim;

const row = async (id: string) => (await sql('select status, delete_reason, deleted_at from orders where id = $1', [id]))[0];
const notices = () => sql(`select payload from notifications where kind = 'order_deleted' order by performed_at, id`);

beforeEach(async () => {
  await resetDb();
  tab = await tabletClient(SEED.tablets.A);
  owner = await ownerClient();
  sim = new TabletSim(tab, SEED.tablets.A);
  await sim.openShift('Lan');
});

describe('owner_delete_order', () => {
  it('xóa đơn đang mở: status deleted + lý do, audit actor owner, Telegram ghi chủ', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    await sim.serve(o.id);
    const { error } = await owner.rpc('owner_delete_order', { p_order: o.id, p_reason: 'customer_left' });
    expect(error).toBeNull();
    expect(await row(o.id)).toMatchObject({ status: 'deleted', delete_reason: 'customer_left' });
    const [a] = await sql(`select actor_kind, reason, before, after from audit_log where action = 'order_delete' and entity_id = $1`, [o.id]);
    expect(a).toMatchObject({ actor_kind: 'owner', reason: 'customer_left', before: { status: 'served' }, after: { status: 'deleted' } });
    const [n] = await notices();
    expect(n.payload).toMatchObject({ actor: 'owner', reason: 'customer_left', was_served: true, was_paid: false, recalculated: null });
  });

  it('xóa đơn đã thanh toán của ca đã đóng: bỏ khỏi doanh thu, đánh dấu ca tính lại, Telegram có trước / sau', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    await sim.pay(o.id, 25000);
    const shift = sim.shift;
    expect(await sim.closeShift(0, 0, 25000)).toMatchObject({ status: 'ok' });
    const before = (await owner.rpc('reconcile_shift', { p_shift: shift })).data;

    const { error } = await owner.rpc('owner_delete_order', { p_order: o.id, p_reason: 'mistake' });
    expect(error).toBeNull();
    const after = (await owner.rpc('reconcile_shift', { p_shift: shift })).data;
    expect(after.revenue.total).toBe(before.revenue.total - 25000);
    expect(after.cash.diff).toBe(before.cash.diff + 25000);
    expect((await sql('select recalculated_at from shifts where id = $1', [shift]))[0].recalculated_at).not.toBeNull();
    const [n] = await notices();
    expect(n.payload).toMatchObject({ actor: 'owner', was_paid: true });
    expect(n.payload.recalculated.before[shift].cash.diff).toBe(before.cash.diff);
    expect(n.payload.recalculated.after[shift].cash.diff).toBe(before.cash.diff + 25000);
  });

  it('từ chối: lý do sai, đơn đã xóa, tablet gọi', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    expect((await owner.rpc('owner_delete_order', { p_order: o.id, p_reason: 'vui' })).error).not.toBeNull();
    expect((await tab.rpc('owner_delete_order', { p_order: o.id, p_reason: 'mistake' })).error).not.toBeNull();
    expect((await row(o.id)).status).toBe('open');
    expect((await owner.rpc('owner_delete_order', { p_order: o.id, p_reason: 'mistake' })).error).toBeNull();
    expect((await owner.rpc('owner_delete_order', { p_order: o.id, p_reason: 'other' })).error?.message).toMatch(/đã xóa/);
    expect(await notices()).toHaveLength(1);
  });
});
