import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

// Chủ sửa đơn đã thanh toán thành Ghi nợ, khách nợ mới tạo cùng lúc (SPEC 4.7). Xôi gà = 25.000.

let sim: TabletSim;
let owner: SupabaseClient;

const NEW_ID = '00000000-0000-4000-8000-00000000c0de';
const orderRow = async (id: string) => (await sql('select payment_method, customer_id, owner_edited from orders where id = $1', [id]))[0];

beforeEach(async () => {
  await resetDb();
  const tab = await tabletClient(SEED.tablets.A);
  sim = new TabletSim(tab, SEED.tablets.A);
  await sim.openShift('Lan');
  owner = await ownerClient();
});

describe('owner_edit_order: ghi nợ cho khách mới', () => {
  it('tiền mặt → ghi nợ khách mới: tạo khách (cắt khoảng trắng), gắn đơn, nhật ký người làm là chủ, dư nợ có ngay', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    await sim.pay(o.id, 25000, 'cash');
    const { error } = await owner.rpc('owner_edit_order', {
      p_order: o.id,
      p_payment_method: 'debt',
      p_new_customer: { id: NEW_ID, name: '  Cô Hoa ', description: ' giáo viên ', phone: '' },
    });
    expect(error).toBeNull();
    expect(await orderRow(o.id)).toEqual({ payment_method: 'debt', customer_id: NEW_ID, owner_edited: true });
    expect((await sql('select name, description, phone from customers where id = $1', [NEW_ID]))[0]).toEqual({ name: 'Cô Hoa', description: 'giáo viên', phone: null });
    const [a] = await sql(`select actor_kind from audit_log where action = 'customer_create' and entity_id = $1`, [NEW_ID]);
    expect(a.actor_kind).toBe('owner');
    const bal = ((await owner.rpc('customer_balances')).data ?? []) as Array<{ customer_id: string; balance: number }>;
    expect(bal.find((r) => r.customer_id === NEW_ID)?.balance).toBe(25000);
  });

  it('chặn: không phải ghi nợ, thiếu tên, id sai, id đã có; lỗi thì không tạo khách, đơn giữ nguyên', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    await sim.pay(o.id, 25000, 'cash');
    const bad = [
      { p_payment_method: 'transfer', p_new_customer: { id: NEW_ID, name: 'Hoa' } },
      { p_payment_method: 'debt', p_new_customer: { id: NEW_ID, name: '   ' } },
      { p_payment_method: 'debt', p_new_customer: { id: 'khong-phai-uuid', name: 'Hoa' } },
      { p_payment_method: 'debt', p_new_customer: { id: SEED.customers.dungGv, name: 'Hoa' } },
    ];
    for (const b of bad) {
      const { error } = await owner.rpc('owner_edit_order', { p_order: o.id, ...b });
      expect(error, JSON.stringify(b)).not.toBeNull();
    }
    expect(await sql('select 1 from customers where id = $1', [NEW_ID])).toEqual([]);
    expect(await orderRow(o.id)).toEqual({ payment_method: 'cash', customer_id: null, owner_edited: false });
  });

  it('tablet không gọi được', async () => {
    const o = await sim.createOrder([item('xoiGa')]);
    await sim.pay(o.id, 25000, 'cash');
    const tab = await tabletClient(SEED.tablets.A);
    const { error } = await tab.rpc('owner_edit_order', { p_order: o.id, p_payment_method: 'debt', p_new_customer: { id: NEW_ID, name: 'Hoa' } });
    expect(error).not.toBeNull();
    expect(await sql('select 1 from customers where id = $1', [NEW_ID])).toEqual([]);
  });
});
