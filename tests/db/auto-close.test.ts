// Tự đóng ca theo giờ của quầy (docs/plans/tu-dong-ca.md): `tablet_profiles.auto_close_at`, `private.auto_close_tick`,
// `public.tablet_closed_shift`.
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

let tabA: SupabaseClient;
let simA: TabletSim;

const shift = async (id: string) => (await sql('select * from shifts where id = $1', [id]))[0];
const tickAt = async (iso: string) => (await sql<{ n: number }>('select private.auto_close_tick($1) n', [iso]))[0].n;
const setOpened = (id: string, iso: string) => sql('update shifts set opened_at = $2 where id = $1', [id, iso]);
const setAutoClose = (profile: string, t: string | null) => sql('update tablet_profiles set auto_close_at = $2 where id = $1', [profile, t]);

beforeEach(async () => {
  await resetDb();
  tabA = await tabletClient(SEED.tablets.A);
  simA = new TabletSim(tabA, SEED.tablets.A);
  await simA.openShift('Lan');
});

describe('mốc tự đóng (giờ VN)', () => {
  it.each([
    // mở 18/11 06:00 VN, tự đóng 23:00 ⇒ 23:00 cùng ngày
    ['2026-11-17T23:00:00Z', '23:00', '2026-11-18T16:00:00.000Z'],
    // mở 23:30 VN, tự đóng 23:00 ⇒ 23:00 hôm sau, không đóng ngay
    ['2026-11-18T16:30:00Z', '23:00', '2026-11-19T16:00:00.000Z'],
    // mở 22:00 VN, tự đóng 02:00 ⇒ qua nửa đêm
    ['2026-11-18T15:00:00Z', '02:00', '2026-11-18T19:00:00.000Z'],
    // mở đúng giờ tự đóng ⇒ hôm sau
    ['2026-11-18T16:00:00Z', '23:00', '2026-11-19T16:00:00.000Z'],
  ])('mở %s, tự đóng %s ⇒ %s', async (opened, at, due) => {
    const [r] = await sql('select private.auto_close_due($1, $2) d', [opened, at]);
    expect(new Date(r.d).toISOString()).toBe(due);
  });
});

describe('auto_close_tick', () => {
  it('cron chạy mỗi phút', async () => {
    const [j] = await sql(`select schedule, command from cron.job where jobname = 'laodai-auto-close-shifts'`);
    expect(j).toMatchObject({ schedule: '* * * * *', command: expect.stringContaining('auto_close_tick') });
  });

  it('quầy tắt (null) ⇒ không đóng', async () => {
    await setOpened(simA.shift, '2026-11-17T23:00:00Z');
    expect(await tickAt('2026-11-25T00:00:00Z')).toBe(0);
    expect((await shift(simA.shift)).status).toBe('open');
  });

  it('chưa tới mốc ⇒ không đóng; tới mốc ⇒ đóng không có số đếm, chỉ một lần', async () => {
    await setAutoClose(SEED.tablets.A, '23:00');
    await setOpened(simA.shift, '2026-11-17T23:00:00Z');
    expect(await tickAt('2026-11-18T15:59:00Z')).toBe(0);
    expect(await tickAt('2026-11-18T16:00:00Z')).toBe(1);
    expect(await tickAt('2026-11-18T16:01:00Z')).toBe(0);

    const s = await shift(simA.shift);
    expect(s).toMatchObject({
      status: 'closed', auto_closed: true,
      close_boxes_left: null, close_plates_left: null, close_cans_left: null, close_cash_counted: null,
    });
    expect(new Date(s.closed_at).toISOString()).toBe('2026-11-18T16:00:00.000Z');

    const [a] = await sql(`select actor_kind, reason from audit_log where action = 'shift_close' and shift_id = $1`, [simA.shift]);
    expect(a).toEqual({ actor_kind: 'system', reason: 'auto_close' });

    const [n] = await sql(`select payload from notifications where kind = 'shift_close'`);
    expect(n.payload).toMatchObject({ auto: true, adjusted: false, shift_id: simA.shift });
    expect(n.payload.reconcile.cash.counted).toBeNull();
    expect(n.payload.reconcile.cash.diff).toBeNull();
    expect(n.payload.reconcile.boxes).toMatchObject({ used: null, diff: null });
  });

  it('đơn mở vẫn thuộc ca cũ, quầy mở được ca mới và thu đơn đó', async () => {
    await setAutoClose(SEED.tablets.A, '23:00');
    const o = await simA.createOrder([item('xoiGa')]);
    await setOpened(simA.shift, '2026-11-17T23:00:00Z');
    await tickAt('2026-11-18T16:00:00Z');

    expect(await simA.closeShift(0, 0, 0)).toMatchObject({ status: 'rejected', reason: 'shift_not_open' });
    expect((await simA.openShift('Mai')).status).toBe('ok');
    expect((await simA.pay(o.id, o.total)).status).toBe('ok');
  });

  it('ca đóng tay rồi thì tick bỏ qua', async () => {
    await setAutoClose(SEED.tablets.A, '23:00');
    await simA.closeShift(1, 2, 3000);
    await setOpened(simA.shift, '2026-11-17T23:00:00Z');
    expect(await tickAt('2026-11-19T00:00:00Z')).toBe(0);
    expect(await shift(simA.shift)).toMatchObject({ auto_closed: false, close_cash_counted: 3000 });
  });
});

describe('tablet_closed_shift', () => {
  it('tablet đọc được giờ đóng + cờ tự đóng của ca quầy mình, không có số đếm; quầy khác / ca đang mở ⇒ null', async () => {
    const id = simA.shift;
    const read = async (c: SupabaseClient) => {
      const { data, error } = await c.rpc('tablet_closed_shift', { p_shift: id });
      if (error) throw error;
      return data;
    };
    expect(await read(tabA)).toBeNull();

    await setAutoClose(SEED.tablets.A, '23:00');
    await setOpened(id, '2026-11-17T23:00:00Z');
    await tickAt('2026-11-18T16:00:00Z');

    const r = await read(tabA);
    expect(Object.keys(r).sort()).toEqual(['auto_closed', 'closed_at', 'id']);
    expect(r).toMatchObject({ id, auto_closed: true });
    expect(await read(await tabletClient(SEED.tablets.B))).toBeNull();
  });

  it('chỉ chủ sửa được giờ tự đóng', async () => {
    const owner = await ownerClient();
    const { error: oErr } = await owner.from('tablet_profiles').update({ auto_close_at: '22:30' }).eq('id', SEED.tablets.A);
    expect(oErr).toBeNull();
    await tabA.from('tablet_profiles').update({ auto_close_at: '01:00' }).eq('id', SEED.tablets.A);
    const [p] = await sql('select auto_close_at::text t from tablet_profiles where id = $1', [SEED.tablets.A]);
    expect(p.t).toBe('22:30:00');
  });
});
