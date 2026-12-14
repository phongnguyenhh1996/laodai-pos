import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, item, debtCustomer } from '../support/ops';
import { SEED } from '../support/seed-ids';

// Bước 9: dashboard, danh sách đơn có lọc, báo cáo (đối chiếu chuyển khoản, theo nhân viên) — chỉ chủ.

let owner: SupabaseClient;
let tabA: SupabaseClient;
const ids: Record<string, string> = {};
let today: string;

const debtTo = (customer: keyof typeof SEED.customers) => ({ customer: debtCustomer(SEED.customers[customer], 'Dũng') });

beforeAll(async () => {
  await resetDb();
  let tabB: SupabaseClient;
  let tabC: SupabaseClient;
  [owner, tabA, tabB, tabC] = await Promise.all([
    ownerClient(), tabletClient(SEED.tablets.A), tabletClient(SEED.tablets.B), tabletClient(SEED.tablets.C),
  ]);
  const a = new TabletSim(tabA, SEED.tablets.A);
  const b = new TabletSim(tabB, SEED.tablets.B);
  const c = new TabletSim(tabC, SEED.tablets.C);
  await a.openShift('Lan');
  await b.openShift('Mai');
  await c.openShift('Hung');

  // Lan – Tablet A: TM 25.000 · CK 15.000 · Nợ 20.000; 1 đơn đang mở; 1 đơn xóa sau khi ra món; 1 lần sửa
  const cash = await a.createOrder([item('xoiGa')]);
  const tr = await a.createOrder([item('xoiXeo', [], 2)]);
  await a.update(tr.id, [{ ...item('xoiXeo'), qty: 1 }]);
  // Hùng – Tablet C (menu Cơm gà): CK 35.000
  const com = await c.createOrder([item('comGa')], { dine_type: 'dinein' });
  const debt = await a.createOrder([item('xoiPate')]);
  const open = await a.createOrder([item('xoiTc')]);
  const del = await a.createOrder([item('xoiGa')]);
  await a.serve(del.id);
  await a.del(del.id);
  await a.pay(cash.id, 25_000);
  await a.pay(tr.id, 15_000, 'transfer');
  await c.pay(com.id, 35_000, 'transfer');
  await a.pay(debt.id, 20_000, 'debt', debtTo('dungGv'));

  // Mai – Tablet B: CK 30.000, thu nợ CK 50.000
  const bTr = await b.createOrder([item('xoiTc')]);
  await b.pay(bTr.id, 30_000, 'transfer');
  await b.debtPayment(SEED.customers.dungGv, 50_000, 'transfer');

  Object.assign(ids, { cash: cash.id, tr: tr.id, com: com.id, debt: debt.id, open: open.id, del: del.id, bTr: bTr.id });
  [{ d: today }] = await sql<{ d: string }>(`select to_char(private.business_date(now()), 'YYYY-MM-DD') as d`);
});

describe('owner_dashboard (Tổng quan hôm nay)', () => {
  it('doanh thu theo quầy và hình thức, thu nợ, đơn xóa, ca đang mở, đơn đang chờ', async () => {
    const { data, error } = await owner.rpc('owner_dashboard');
    expect(error).toBeNull();
    expect(data.date).toBe(today);
    expect(data.revenue).toEqual({ total: 125_000, cash: 25_000, transfer: 80_000, debt: 20_000, orders: 5, portions: 5, ship_fee: 0,
      ship: { shop_orders: 0, external_orders: 0, shop_fee: 0, external_fee: 0, payout: 0, external_profit: 0 } });
    const byProfile = Object.fromEntries(
      (data.by_profile as Array<{ profile_id: string; total: number; transfer: number }>).map((p) => [p.profile_id, [p.total, p.transfer]]),
    );
    expect(byProfile).toEqual({ [SEED.tablets.A]: [60_000, 15_000], [SEED.tablets.B]: [30_000, 30_000], [SEED.tablets.C]: [35_000, 35_000] });
    expect(data.debt_collected).toEqual({ cash: 0, transfer: 50_000 });
    expect(data.deleted).toEqual({ count: 1, served: 1 });
    expect((data.open_shifts as Array<{ staff_name: string }>).map((s) => s.staff_name).sort()).toEqual(['Hùng', 'Lan', 'Mai']);
    expect((data.active_orders as Array<{ id: string; status: string }>).map((o) => [o.id, o.status])).toEqual([[ids.open, 'open']]);
    expect(data.wait).toEqual({ yellow_min: 5, red_min: 10 });
  });
});

describe('owner_report', () => {
  it('bank_check: tổng chuyển khoản theo ngày / quầy + thu nợ CK, để so với app ngân hàng', async () => {
    const { data, error } = await owner.rpc('owner_report', { p_from: today, p_to: today });
    expect(error).toBeNull();
    expect(data.bank_check).toHaveLength(1);
    const [day] = data.bank_check;
    expect(day.date).toBe(today);
    expect(day.profiles.map((p: { profile_id: string; amount: number; orders: number }) => [p.profile_id, p.amount, p.orders])).toEqual([
      [SEED.tablets.A, 15_000, 1],
      [SEED.tablets.B, 30_000, 1],
      [SEED.tablets.C, 35_000, 1],
    ]);
    expect(day.debt_payments).toEqual({ amount: 50_000, count: 1 });
    expect(day.total).toBe(130_000);
    expect(data.revenue.transfer).toBe(80_000);
  });

  it('by_day_profile: tiền mặt = 0 (không phải null) ở quầy không có đơn tiền mặt', async () => {
    const { data } = await owner.rpc('owner_report', { p_from: today, p_to: today });
    const com = data.by_day_profile.find((r: { profile_id: string }) => r.profile_id === SEED.tablets.C);
    expect(com).toMatchObject({ total: 35_000, cash: 0, transfer: 35_000, debt: 0, orders: 1 });
  });

  it('by_staff: TM / CK / Nợ, số đơn, thu nợ, số lần sửa / xóa của từng nhân viên', async () => {
    const { data } = await owner.rpc('owner_report', { p_from: today, p_to: today });
    const by = (id: string) => data.by_staff.find((s: { staff_id: string }) => s.staff_id === id);
    expect(by(SEED.staff.Lan)).toMatchObject({ total: 60_000, cash: 25_000, transfer: 15_000, debt: 20_000, orders: 3, edits: 1, deletes: 1, debt_collected: 0 });
    expect(by(SEED.staff.Mai)).toMatchObject({ total: 30_000, cash: 0, transfer: 30_000, debt: 0, orders: 1, edits: 0, deletes: 0, debt_collected: 50_000 });
    expect(by(SEED.staff.Hung)).toMatchObject({ total: 35_000, transfer: 35_000, orders: 1 });
  });

  it('khoảng ngày khác ⇒ không có số liệu; khoảng ngược ⇒ lỗi', async () => {
    const { data } = await owner.rpc('owner_report', { p_from: '2020-01-01', p_to: '2020-01-02' });
    expect(data.revenue.total).toBe(0);
    expect(data.bank_check).toEqual([]);
    const bad = await owner.rpc('owner_report', { p_from: '2020-01-02', p_to: '2020-01-01' });
    expect(bad.error?.code).toBe('22023');
  });
});

describe('số phần (món có định mức hộp / dĩa)', () => {
  it('mỗi suất món có hộp / dĩa của đơn đã thu = 1 phần; món không có định mức không tính', async () => {
    // Đơn đã thu: xôi gà, xôi xéo (sửa 2 → 1), cơm gà, xôi pate, xôi thập cẩm ⇒ 5 phần; đơn mở / đơn xóa không tính.
    await sql(`update public.products set boxes_takeaway = 0, boxes_dinein = 0, plates_dinein = 0 where id = '${SEED.products.xoiPate}'`);
    try {
      const { data } = await owner.rpc('owner_report', { p_from: today, p_to: today });
      expect(data.revenue).toMatchObject({ orders: 5, portions: 4 });
      const dash = await owner.rpc('owner_dashboard');
      const byProfile = Object.fromEntries(
        (dash.data.by_profile as Array<{ profile_id: string; portions: number }>).map((p) => [p.profile_id, p.portions]),
      );
      expect(byProfile).toEqual({ [SEED.tablets.A]: 2, [SEED.tablets.B]: 1, [SEED.tablets.C]: 1 });
    } finally {
      await sql(`update public.products set boxes_takeaway = 1, boxes_dinein = 1 where id = '${SEED.products.xoiPate}'`);
    }
  });

  it('owner_shift_portions: số phần của đơn thu trong ca; tablet không gọi được', async () => {
    const [{ id }] = await sql<{ id: string }>(`select paid_shift_id as id from public.orders where id = '${ids.cash}'`);
    const { data, error } = await owner.rpc('owner_shift_portions', { p_shift: id });
    expect(error).toBeNull();
    expect(data).toBe(3);
    const denied = await tabA.rpc('owner_shift_portions', { p_shift: id });
    expect(denied.error?.code).toBe('42501');
  });
});

describe('owner_orders (lọc đơn)', () => {
  const list = async (args: Record<string, unknown>) => {
    const { data, error } = await owner.rpc('owner_orders', args);
    expect(error).toBeNull();
    return (data as Array<{ id: string }>).map((o) => o.id).sort();
  };

  it('theo ngày / quầy / nhân viên / hình thức / trạng thái (bao gồm đã xóa)', async () => {
    expect(await list({ p_date: today })).toEqual(Object.values(ids).sort());
    expect(await list({ p_date: '2020-01-01' })).toEqual([]);
    expect(await list({ p_status: 'deleted' })).toEqual([ids.del]);
    expect(await list({ p_method: 'transfer' })).toEqual([ids.tr, ids.com, ids.bTr].sort());
    expect(await list({ p_profile: SEED.tablets.C })).toEqual([ids.com]);
    expect(await list({ p_staff: SEED.staff.Mai })).toEqual([ids.bTr]);
    expect(await list({ p_staff: SEED.staff.Lan, p_method: 'debt' })).toEqual([ids.debt]);
  });

  it('mỗi dòng có người mở / người thu, khách nợ, món', async () => {
    const { data } = await owner.rpc('owner_orders', { p_method: 'debt' });
    expect(data[0]).toMatchObject({
      id: ids.debt,
      status: 'paid',
      opened_by: 'Lan',
      paid_by: 'Lan',
      tablet_profile_id: SEED.tablets.A,
      tablet_name: 'Tablet A',
      customer_label: expect.stringContaining('Dũng'),
      items: [{ qty: 1 }],
    });
  });
});

describe('tablet không gọi được hàm của chủ', () => {
  it.each([
    ['owner_dashboard', {}],
    ['owner_orders', {}],
    ['owner_report', { p_from: '2020-01-01', p_to: '2100-01-01' }],
  ])('%s', async (fn, args) => {
    const { data, error } = await tabA.rpc(fn, args);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
  });
});
