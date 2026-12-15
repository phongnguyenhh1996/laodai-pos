import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { anonClient, ownerClient, resetDb, sql, tabletClient, withPg } from '../support/db';
import { TabletSim, debtCustomer, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

// Sổ nợ quản lý khách: chủ sửa, ẩn / hiện lại, thống kê đơn đã mua. Xôi gà = 25.000.

let tab: SupabaseClient;
let owner: SupabaseClient;
let sim: TabletSim;

const A = SEED.customers.dungGv;
const B = SEED.customers.dungPhuongB;
const PRICE = SEED.prices.xoiGa;

const customer = async (id: string) =>
  (await sql('select name, description, phone, address, hidden_at from customers where id = $1', [id]))[0];
const isHidden = async (id: string) => (await customer(id)).hidden_at !== null;
const logs = (action: string, id = A) =>
  sql('select actor_kind, staff_id, shift_id, before, after from audit_log where action = $1 and entity_id = $2 order by synced_at', [action, id]);
const setHidden = (id: string, hidden: boolean | null, c = owner) => c.rpc('owner_set_customer_hidden', { p_customer: id, p_hidden: hidden });
const hide = async (id: string) => {
  expect((await setHidden(id, true)).error).toBeNull();
  expect(await isHidden(id)).toBe(true);
};
const edit = (fields: Record<string, unknown>, c = owner, id = A) =>
  c.rpc('owner_update_customer', { p_customer: id, p_name: 'Dũng', p_description: null, p_phone: null, p_address: null, ...fields });
const stats = async (id: string) => {
  const { data, error } = await owner.rpc('owner_customer_stats', { p_customer: id });
  expect(error).toBeNull();
  return data as { orders: number; total: number; last_paid_at: string | null };
};

const ship = (id: string, name = 'Dũng') => ({
  dine_type: 'delivery' as const, address: '12 Lê Lợi', customer: { id, name, description: null, phone: null },
});
/** Đơn ghi nợ đã thanh toán của khách. */
const debtOrder = async (id: string) => {
  const o = await sim.createOrder([item('xoiGa')]);
  expect(await sim.pay(o.id, PRICE, 'debt', { customer: debtCustomer(id, 'Dũng') })).toMatchObject({ status: 'ok' });
  return o.id;
};
/** Đơn ship đã trả tiền mặt của khách. */
const shipPaid = async (id: string, fee = 0) => {
  const o = await sim.createOrder([item('xoiGa')], { ...ship(id), ship_fee: fee });
  expect(o.result).toMatchObject({ status: 'ok' });
  expect(await sim.pay(o.id, PRICE + fee)).toMatchObject({ status: 'ok' });
  return o.id;
};

beforeEach(async () => {
  await resetDb();
  tab = await tabletClient(SEED.tablets.A);
  owner = await ownerClient();
  sim = new TabletSim(tab, SEED.tablets.A);
  await sim.openShift('Lan');
});

describe('phân quyền', () => {
  it('tablet và khách vãng lai gọi 3 RPC đều bị từ chối, dữ liệu không đổi', async () => {
    const before = await customer(A);
    for (const c of [tab, anonClient()]) {
      expect((await edit({ p_name: 'Hack' }, c)).error).not.toBeNull();
      expect((await setHidden(A, true, c)).error).not.toBeNull();
      expect((await c.rpc('owner_customer_stats', { p_customer: A })).error).not.toBeNull();
    }
    expect(await customer(A)).toEqual(before);
  });
});

describe('owner_update_customer', () => {
  it('cắt khoảng trắng, ô trống thành null, nhật ký đủ trước / sau', async () => {
    const before = await customer(A);
    const { data, error } = await edit({ p_name: '  Dũng mới ', p_description: '  ', p_phone: ' 0909 ', p_address: ' 5 Hai Bà Trưng ' });
    expect(error).toBeNull();
    const after = { name: 'Dũng mới', description: null, phone: '0909', address: '5 Hai Bà Trưng' };
    expect(data).toMatchObject(after);
    expect(await customer(A)).toMatchObject(after);
    const log = await logs('customer_update');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor_kind: 'owner', before: { name: before.name, phone: before.phone }, after });
  });

  it('cắt độ dài như lúc tạo khách', async () => {
    await edit({ p_name: 'n'.repeat(99), p_description: 'd'.repeat(99), p_phone: '1'.repeat(99), p_address: 'a'.repeat(300) });
    const c = await customer(A);
    expect([c.name, c.description, c.phone, c.address].map((s) => s.length)).toEqual([60, 80, 20, 200]);
  });

  it('lưu mà không đổi gì ⇒ không thêm nhật ký', async () => {
    await edit({ p_name: 'Dũng mới' });
    expect((await edit({ p_name: 'Dũng mới' })).error).toBeNull();
    expect(await logs('customer_update')).toHaveLength(1);
  });

  it('từ chối tên trống và khách không có; SĐT trùng khách khác vẫn lưu', async () => {
    const before = await customer(A);
    expect((await edit({ p_name: '   ' })).error).not.toBeNull();
    expect((await edit({ p_name: null })).error).not.toBeNull();
    expect((await edit({}, owner, crypto.randomUUID())).error).not.toBeNull();
    expect(await customer(A)).toEqual(before);
    await edit({ p_phone: '0911' });
    expect((await edit({ p_phone: '0911' }, owner, B)).error).toBeNull();
  });

  it('địa chỉ giao của đơn cũ giữ nguyên', async () => {
    const id = await shipPaid(A);
    await edit({ p_address: 'Chỗ mới' });
    expect((await sql('select address from orders where id = $1', [id]))[0].address).toBe('12 Lê Lợi');
  });
});

describe('owner_set_customer_hidden', () => {
  it('ẩn rồi hiện lại, có nhật ký trước / sau; bấm lặp lại không thêm nhật ký', async () => {
    await hide(A);
    await hide(A);
    expect((await setHidden(A, false)).error).toBeNull();
    expect((await setHidden(A, false)).error).toBeNull();
    expect(await isHidden(A)).toBe(false);
    const h = await logs('customer_hide');
    const u = await logs('customer_unhide');
    expect(h).toEqual([expect.objectContaining({ actor_kind: 'owner', before: expect.objectContaining({ hidden_at: null }) })]);
    expect(h[0].after.hidden_at).not.toBeNull();
    expect(u).toEqual([expect.objectContaining({ actor_kind: 'owner', after: expect.objectContaining({ hidden_at: null }) })]);
    expect(u[0].before.hidden_at).not.toBeNull();
  });

  it('dư nợ khác 0 (còn nợ hoặc trả dư) ⇒ từ chối; trả đúng hết ⇒ ẩn được', async () => {
    await debtOrder(A);
    expect((await setHidden(A, true)).error?.message).toMatch(/dư nợ/);
    await sim.debtPayment(A, PRICE + 1000);
    expect((await setHidden(A, true)).error).not.toBeNull();
    expect(await isHidden(A)).toBe(false);
    expect(await logs('customer_hide')).toEqual([]);

    await debtOrder(B);
    await sim.debtPayment(B, PRICE);
    await hide(B);
  });

  it('từ chối khách không có, thiếu trạng thái', async () => {
    expect((await setHidden(crypto.randomUUID(), true)).error).not.toBeNull();
    expect((await setHidden(A, null)).error).not.toBeNull();
  });
});

describe('khách ẩn tự hiện lại', () => {
  it('đơn ship mới gắn khách ẩn: nhận đơn, hiện lại, nhật ký ghi nhân viên của ca', async () => {
    await hide(A);
    const o = await sim.createOrder([item('xoiGa')], ship(A));
    expect(o.result.status).toBe('ok');
    expect(await isHidden(A)).toBe(false);
    const u = await logs('customer_unhide');
    expect(u).toEqual([expect.objectContaining({ actor_kind: 'staff', staff_id: SEED.staff.Lan, shift_id: sim.shift })]);
    expect(u[0].before.hidden_at).not.toBeNull();
    expect(u[0].after.hidden_at).toBeNull();
  });

  it('sửa đơn đang mở sang khách ẩn', async () => {
    const o = await sim.createOrder([item('xoiGa')], ship(B));
    await hide(A);
    expect((await sim.update(o.id, [item('xoiGa')], ship(A))).status).toBe('ok');
    expect(await isHidden(A)).toBe(false);
  });

  it('thanh toán ghi nợ cho khách ẩn', async () => {
    await hide(A);
    await debtOrder(A);
    expect(await isHidden(A)).toBe(false);
  });

  it('đơn ship có sẵn của khách ẩn: trả tiền mặt ⇒ vẫn ẩn; ghi nợ ⇒ hiện lại', async () => {
    const cash = await sim.createOrder([item('xoiGa')], ship(A));
    const debt = await sim.createOrder([item('xoiGa')], ship(A));
    await hide(A);
    expect((await sim.pay(cash.id, PRICE)).status).toBe('ok');
    expect(await isHidden(A)).toBe(true);
    expect((await sim.pay(debt.id, PRICE, 'debt', { customer: debtCustomer(A, 'Dũng') })).status).toBe('ok');
    expect(await isHidden(A)).toBe(false);
  });

  it('chủ sửa đơn cũ thành ghi nợ ⇒ hiện lại, nhật ký ghi chủ', async () => {
    const id = await shipPaid(A);
    await hide(A);
    expect((await owner.rpc('owner_edit_order', { p_order: id, p_payment_method: 'debt' })).error).toBeNull();
    expect(await isHidden(A)).toBe(false);
    expect(await logs('customer_unhide')).toEqual([expect.objectContaining({ actor_kind: 'owner' })]);
  });

  it('chủ đổi tổng tiền đơn ghi nợ cũ ⇒ hiện lại', async () => {
    const id = await debtOrder(A);
    await sim.debtPayment(A, PRICE);
    await hide(A);
    expect((await owner.rpc('owner_edit_order', { p_order: id, p_items: [item('xoiGa', [], 2)] })).error).toBeNull();
    expect(await isHidden(A)).toBe(false);
  });

  it('chuyển nợ sang khách ẩn ⇒ hiện lại', async () => {
    const id = await debtOrder(B);
    await hide(A);
    expect((await owner.rpc('owner_transfer_debt', { p_order_ids: [id], p_to: A })).error).toBeNull();
    expect(await isHidden(A)).toBe(false);
  });

  it('sửa thứ khác trong đơn cũ, xóa đơn cũ ⇒ vẫn ẩn, không có nhật ký hiện lại', async () => {
    const cash = await shipPaid(A);
    const debt = await debtOrder(A);
    await sim.debtPayment(A, PRICE);
    await hide(A);
    // Đơn không ghi nợ đổi hình thức, đổi món (đổi tổng).
    expect((await owner.rpc('owner_edit_order', { p_order: cash, p_payment_method: 'transfer' })).error).toBeNull();
    expect((await owner.rpc('owner_edit_order', { p_order: cash, p_items: [item('xoiGa', [], 3)] })).error).toBeNull();
    // Đơn ghi nợ lưu lại, tổng không đổi.
    expect((await owner.rpc('owner_edit_order', { p_order: debt, p_items: [item('xoiGa')] })).error).toBeNull();
    expect((await owner.rpc('owner_delete_order', { p_order: cash, p_reason: 'mistake' })).error).toBeNull();
    expect(await isHidden(A)).toBe(true);
    expect(await logs('customer_unhide')).toEqual([]);
  });

  // Hai giao dịch chồng nhau: bên sau phải chờ bên trước, không bao giờ ra "vừa ẩn vừa nợ".
  const asOwner = `select set_config('request.jwt.claims', '{"app_metadata":{"role":"owner"}}', true)`;
  const waitForLock = async () => {
    for (let i = 0; i < 100; i++) {
      const [r] = await sql(`select count(*)::int n from pg_stat_activity where wait_event_type = 'Lock'`);
      if (r.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('Không thấy giao dịch nào chờ khóa');
  };

  it('ẩn trong lúc đơn ship đang được ghi nợ dở ⇒ lệnh ẩn chờ rồi bị từ chối', async () => {
    const id = await shipPaid(A);
    await withPg(async (c1) => {
      await c1.query('begin');
      await c1.query(asOwner);
      await c1.query(`select public.owner_edit_order($1, p_payment_method => 'debt')`, [id]);
      const hiding = Promise.resolve(setHidden(A, true));
      await waitForLock();
      await c1.query('commit');
      expect((await hiding).error?.message).toMatch(/dư nợ/);
    });
    expect(await isHidden(A)).toBe(false);
  });

  it('ghi nợ trong lúc lệnh ẩn chưa xong ⇒ đơn chờ rồi hiện lại khách', async () => {
    const id = await shipPaid(A);
    await withPg(async (c1) => {
      await c1.query('begin');
      await c1.query(asOwner);
      await c1.query('select public.owner_set_customer_hidden($1, true)', [A]);
      const editing = Promise.resolve(owner.rpc('owner_edit_order', { p_order: id, p_payment_method: 'debt' }));
      await waitForLock();
      await c1.query('commit');
      expect((await editing).error).toBeNull();
    });
    expect(await isHidden(A)).toBe(false);
  });
});

describe('owner_customer_stats', () => {
  it('đếm đơn ship + ghi nợ đã thanh toán, gồm phí ship; bỏ đơn đang mở, đơn xóa, đơn khách khác', async () => {
    expect(await stats(A)).toEqual({ orders: 0, total: 0, last_paid_at: null });
    await shipPaid(A, 10000);
    const last = await debtOrder(A);
    await debtOrder(B);
    await sim.createOrder([item('xoiGa')], ship(A));
    const gone = await shipPaid(A);
    expect((await owner.rpc('owner_delete_order', { p_order: gone, p_reason: 'mistake' })).error).toBeNull();

    const s = await stats(A);
    expect(s).toMatchObject({ orders: 2, total: PRICE * 2 + 10000 });
    const [o] = await sql('select paid_at from orders where id = $1', [last]);
    expect(new Date(s.last_paid_at!).getTime()).toBe(o.paid_at.getTime());
  });
});
