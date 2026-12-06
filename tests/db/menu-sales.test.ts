// Món bán chạy: `menu_sales()` đếm số phần bán 30 ngày gần nhất để tablet xếp bảng chọn.
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

let tab: SupabaseClient;
let sim: TabletSim;

const sales = async (c: SupabaseClient) => {
  const { data, error } = await c.rpc('menu_sales');
  if (error) throw error;
  return Object.fromEntries((data as Array<{ item_kind: string; item_id: string; qty: number }>).map((r) => [`${r.item_kind}:${r.item_id}`, Number(r.qty)]));
};

beforeEach(async () => {
  await resetDb();
  tab = await tabletClient(SEED.tablets.A);
  sim = new TabletSim(tab, SEED.tablets.A);
  await sim.openShift('Lan');
});

describe('món bán chạy', () => {
  it('đếm món / topping / combo; bỏ đơn xóa, dòng đã bỏ và đơn quá 30 ngày', async () => {
    // 2 xôi gà trứng (đúng combo) + 1 xôi xéo chả ruốc (topping đảo thứ tự vẫn là combo) + 1 xôi gà trứng chả (không phải combo).
    await sim.createOrder([item('xoiGa', ['trung'], 2), item('xoiXeo', ['ruoc', 'cha']), item('xoiGa', ['trung', 'cha'])]);
    const deleted = await sim.createOrder([item('xoiPate', [], 5)]);
    await sim.del(deleted.id);
    const old = await sim.createOrder([item('xoiTc', [], 7)]);
    await sql(`update orders set created_at = now() - interval '31 days' where id = $1`, [old.id]);

    expect(await sales(tab)).toEqual({
      [`product:${SEED.products.xoiGa}`]: 3,
      [`product:${SEED.products.xoiXeo}`]: 1,
      [`topping:${SEED.toppings.trung}`]: 3,
      [`topping:${SEED.toppings.cha}`]: 2,
      [`topping:${SEED.toppings.ruoc}`]: 1,
      [`combo:${SEED.combos.xoiGaTrung}`]: 2,
      [`combo:${SEED.combos.xoiXeoChaRuoc}`]: 1,
    });

    await sql(`update order_items set removed_at = now() where product_id = $1`, [SEED.products.xoiXeo]);
    expect((await sales(tab))[`product:${SEED.products.xoiXeo}`]).toBeUndefined();
  });

  it('gộp mọi điểm bán; chủ và tablet khác đều đọc được', async () => {
    await sim.createOrder([item('xoiGa')]);
    const tabB = await tabletClient(SEED.tablets.B);
    expect((await sales(tabB))[`product:${SEED.products.xoiGa}`]).toBe(1);
    expect((await sales(await ownerClient()))[`product:${SEED.products.xoiGa}`]).toBe(1);
  });
});
