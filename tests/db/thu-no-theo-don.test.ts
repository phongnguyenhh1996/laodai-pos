import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ReconcileResult } from '../../supabase/functions/_shared/reconcile';
import { ownerClient, resetDb, sql, tabletClient } from '../support/db';
import { TabletSim, debtCustomer, item } from '../support/ops';
import { SEED } from '../support/seed-ids';

// Thu nợ theo đơn (ADR 0012, SPEC 4.5, 4.7, 5). Xôi gà 25.000, xôi xéo 15.000, xôi pate 20.000.

const DUNG = SEED.customers.dungGv;
const DUNG_B = SEED.customers.dungPhuongB;

let sim: TabletSim;
let owner: SupabaseClient;

beforeEach(async () => {
  await resetDb();
  sim = new TabletSim(await tabletClient(SEED.tablets.A), SEED.tablets.A);
  await sim.openShift('Lan');
  owner = await ownerClient();
});

/** Tạo một đơn rồi ghi nợ cho khách. */
async function debtOrder(product: 'xoiGa' | 'xoiXeo' | 'xoiPate', customer = DUNG) {
  const o = await sim.createOrder([item(product)]);
  await sim.pay(o.id, o.total, 'debt', { customer: debtCustomer(customer, 'Dũng') });
  const [r] = await sql<{ code: string }>('select code from orders where id = $1', [o.id]);
  return { id: o.id, total: o.total, code: r.code };
}

const pay = (orderIds: string[], method: 'cash' | 'transfer' = 'cash', customer = DUNG, id = crypto.randomUUID()) =>
  owner.rpc('owner_record_debt_payment', { p_id: id, p_customer: customer, p_order_ids: orderIds, p_method: method });

const balance = async (customer = DUNG) =>
  ((await owner.rpc('customer_balances')).data as Array<{ customer_id: string; balance: number }>).find((r) => r.customer_id === customer)?.balance ?? 0;

const reconcile = async (shift: string) => (await owner.rpc('reconcile_shift', { p_shift: shift })).data as ReconcileResult;

describe('owner_record_debt_payment', () => {
  it('trả đơn mới khi đơn cũ chưa trả: tiền = tổng đơn chọn (server tính), gán đúng đơn, nhật ký + Telegram kèm mã đơn', async () => {
    const old = await debtOrder('xoiGa');
    const a = await debtOrder('xoiXeo');
    const b = await debtOrder('xoiPate');
    const { data, error } = await pay([b.id, a.id], 'transfer');
    expect(error).toBeNull();
    expect(data).toMatchObject({ amount: 35_000, order_codes: [a.code, b.code], balance: 25_000 });
    expect(await sql('select order_id, amount from debt_payment_orders order by amount')).toEqual([
      { order_id: a.id, amount: 15_000 },
      { order_id: b.id, amount: 20_000 },
    ]);
    const [p] = await sql('select amount, method, shift_id from debt_payments');
    expect(p).toEqual({ amount: 35_000, method: 'transfer', shift_id: null });
    expect(await balance()).toBe(old.total);
    // Đơn vẫn là đơn nợ (ADR 0012: không đổi payment_method).
    expect((await sql('select payment_method from orders where id = $1', [a.id]))[0].payment_method).toBe('debt');
    const [au] = await sql(`select actor_kind, after from audit_log where action = 'debt_payment'`);
    expect(au.actor_kind).toBe('owner');
    expect(au.after.order_codes).toEqual([a.code, b.code]);
    const [n] = await sql(`select payload from notifications where kind = 'debt_paid'`);
    expect(n.payload).toMatchObject({ amount: 35_000, method: 'transfer', balance: 25_000, order_codes: [a.code, b.code] });
  });

  it('idempotent: gửi lại cùng mã ⇒ kết quả cũ, không thu hai lần; cùng mã khác nội dung ⇒ lỗi', async () => {
    const a = await debtOrder('xoiGa');
    const b = await debtOrder('xoiXeo');
    const id = crypto.randomUUID();
    expect((await pay([a.id], 'cash', DUNG, id)).error).toBeNull();
    const again = await pay([a.id], 'cash', DUNG, id);
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ id, amount: 25_000 });
    expect(await sql('select count(*)::int n from debt_payments')).toEqual([{ n: 1 }]);
    expect((await pay([b.id], 'cash', DUNG, id)).error).not.toBeNull();
    expect((await pay([a.id], 'transfer', DUNG, id)).error).not.toBeNull();
    expect(await balance()).toBe(b.total);
  });

  it('từ chối: đơn đã trả, đơn của khách khác, đơn đã xóa, đơn không phải nợ, không chọn đơn, hình thức sai; lỗi thì không ghi gì', async () => {
    const a = await debtOrder('xoiGa');
    const other = await debtOrder('xoiXeo', DUNG_B);
    const gone = await debtOrder('xoiPate');
    expect((await owner.rpc('owner_delete_order', { p_order: gone.id, p_reason: 'mistake' })).error).toBeNull();
    const cash = await sim.createOrder([item('xoiGa')]);
    await sim.pay(cash.id, cash.total, 'cash');
    expect((await pay([a.id])).error).toBeNull();

    const bad: Array<[string, Awaited<ReturnType<typeof pay>>]> = [
      ['đã trả', await pay([a.id])],
      ['khách khác', await pay([other.id])],
      ['đã xóa', await pay([gone.id])],
      ['không phải nợ', await pay([cash.id])],
      ['không chọn đơn', await pay([])],
      ['hình thức', await owner.rpc('owner_record_debt_payment', { p_id: crypto.randomUUID(), p_customer: DUNG_B, p_order_ids: [other.id], p_method: 'debt' })],
      ['trộn đơn đã trả', await pay([a.id, other.id], 'cash', DUNG_B)],
    ];
    for (const [name, r] of bad) expect(r.error, name).not.toBeNull();
    expect(await sql('select count(*)::int n from debt_payments')).toEqual([{ n: 1 }]);
    expect(await sql('select count(*)::int n from debt_payment_orders')).toEqual([{ n: 1 }]);
  });

  it('khách đã gộp: thu được đơn của khách con khi chọn khách gốc', async () => {
    const child = await debtOrder('xoiXeo', DUNG_B);
    await sql('update customers set merged_into_id = $1 where id = $2', [DUNG, DUNG_B]);
    const { error } = await pay([child.id]);
    expect(error).toBeNull();
    expect(await balance()).toBe(0);
  });

  it('tablet không gọi được, không đọc được debt_payment_orders', async () => {
    const a = await debtOrder('xoiGa');
    expect((await pay([a.id])).error).toBeNull();
    const tab = await tabletClient(SEED.tablets.A);
    const r = await tab.rpc('owner_record_debt_payment', { p_id: crypto.randomUUID(), p_customer: DUNG, p_order_ids: [a.id], p_method: 'cash' });
    expect(r.error).not.toBeNull();
    expect((await tab.from('debt_payment_orders').select('*')).data ?? []).toEqual([]);
    expect((await owner.from('debt_payment_orders').select('order_id')).data).toEqual([{ order_id: a.id }]);
  });
});

describe('đơn nợ đã trả bị khóa', () => {
  it('chuyển nợ, đổi tiền / hình thức / khách, xóa: bị chặn; đơn giữ nguyên. Đơn chưa trả vẫn chuyển được', async () => {
    const a = await debtOrder('xoiGa');
    const open = await debtOrder('xoiXeo');
    expect((await pay([a.id])).error).toBeNull();
    const before = (await sql('select total, payment_method, customer_id, status from orders where id = $1', [a.id]))[0];

    const t = await owner.rpc('owner_transfer_debt', { p_order_ids: [a.id], p_to: DUNG_B });
    expect(t.error?.message).toContain('đã được trả');
    for (const args of [
      { p_items: [item('xoiXeo')] },
      { p_payment_method: 'cash' },
      { p_customer_id: DUNG_B },
    ]) {
      const r = await owner.rpc('owner_edit_order', { p_order: a.id, ...args });
      expect(r.error?.message, JSON.stringify(args)).toBe('Đơn đã được trả, không sửa được phần này');
    }
    const d = await owner.rpc('owner_delete_order', { p_order: a.id, p_reason: 'mistake' });
    expect(d.error?.message).toContain('không xóa được');
    expect((await sql('select total, payment_method, customer_id, status from orders where id = $1', [a.id]))[0]).toEqual(before);

    expect((await owner.rpc('owner_transfer_debt', { p_order_ids: [open.id], p_to: DUNG_B })).error).toBeNull();
  });

  it('sửa món không đổi tổng tiền vẫn được', async () => {
    const a = await debtOrder('xoiGa');
    expect((await pay([a.id])).error).toBeNull();
    const r = await owner.rpc('owner_edit_order', { p_order: a.id, p_items: [item('xoiGa')] });
    expect(r.error).toBeNull();
  });
});

describe('đối soát + báo cáo', () => {
  it('chủ thu TM đơn của ca đã đóng: kỳ vọng ca ghi nợ tăng đúng một lần, Nợ → TM, doanh thu không đổi, có dòng sau khi đóng ca', async () => {
    const a = await debtOrder('xoiGa');
    const b = await debtOrder('xoiXeo');
    const shift = sim.shift;
    expect(await sim.closeShift(0, 0, 0)).toMatchObject({ status: 'ok' });
    const before = await reconcile(shift);

    expect((await pay([a.id], 'cash')).error).toBeNull();
    expect((await pay([b.id], 'transfer')).error).toBeNull();
    const after = await reconcile(shift);
    expect(after.cash.expected).toBe(before.cash.expected + 25_000);
    expect(after.revenue).toEqual({ ...before.revenue, cash: before.revenue.cash + 25_000, transfer: before.revenue.transfer + 15_000, debt: 0 });
    expect(after.debt_paid_after_close).toEqual({ cash: 25_000, codes: [a.code] });
    expect(after.debt_collected).toEqual({ cash: 0, transfer: 0 });

    // Báo cáo ngày / quầy / nhân viên và dashboard cũng đổi Nợ → TM / CK.
    const today = (await sql(`select private.business_date(now())::text d`))[0].d as string;
    const rep = (await owner.rpc('owner_report', { p_from: today, p_to: today })).data;
    expect(rep.revenue).toMatchObject({ total: 40_000, cash: 25_000, transfer: 15_000, debt: 0 });
    expect(rep.by_day_profile[0]).toMatchObject({ total: 40_000, cash: 25_000, transfer: 15_000, debt: 0 });
    expect(rep.by_staff.find((s: { staff_id: string }) => s.staff_id === SEED.staff.Lan)).toMatchObject({ cash: 25_000, transfer: 15_000, debt: 0 });
    const dash = (await owner.rpc('owner_dashboard')).data;
    expect(dash.revenue).toMatchObject({ cash: 25_000, transfer: 15_000, debt: 0 });
    const [sum] = await sql(`select private.build_daily_summary(private.business_date(now())) s`);
    expect(sum.s.revenue).toEqual({ total: 40_000, cash: 25_000, transfer: 15_000, debt: 0 });
  });

  it('lần thu cũ của nhân viên (có shift_id) đã gán đơn: chỉ tính ở ca thu, không cộng lần hai vào ca ghi nợ', async () => {
    await debtOrder('xoiGa');
    const first = sim.shift;
    expect(await sim.closeShift(0, 0, 0)).toMatchObject({ status: 'ok' });
    const before = await reconcile(first);
    await sim.openShift('Mai');
    expect(await sim.debtPayment(DUNG, 25_000, 'cash')).toMatchObject({ status: 'ok' });
    expect(await sql('select private.allocate_legacy_debt_payments() n')).toEqual([{ n: 1 }]);

    const r1 = await reconcile(first);
    expect(r1.cash.expected).toBe(before.cash.expected);
    expect(r1.revenue).toMatchObject({ cash: 25_000, debt: 0 });
    expect(r1.debt_paid_after_close).toEqual({ cash: 0, codes: [] });
    const r2 = await reconcile(sim.shift);
    expect(r2.debt_collected.cash).toBe(25_000);
  });
});

describe('gán lần thu cũ (migration)', () => {
  const allocate = () => sql('select private.allocate_legacy_debt_payments() n');
  const allocated = async () =>
    (await sql<{ code: string; amount: number }>(
      'select o.code, d.amount from debt_payment_orders d join orders o on o.id = d.order_id order by o.paid_at')).map((r) => r.code);

  it('cũ nhất trước, một lần thu trả được nhiều đơn; dư nợ trước và sau bằng nhau', async () => {
    const a = await debtOrder('xoiGa');
    const b = await debtOrder('xoiXeo');
    await debtOrder('xoiPate');
    expect(await sim.debtPayment(DUNG, 40_000)).toMatchObject({ status: 'ok' });
    const bal = await balance();
    expect(await allocate()).toEqual([{ n: 2 }]);
    expect(await allocated()).toEqual([a.code, b.code]);
    expect(await balance()).toBe(bal);
    // Chạy lại không gán thêm.
    expect(await allocate()).toEqual([{ n: 0 }]);
  });

  it('gộp khách: lần thu của khách con trả đơn của khách gốc', async () => {
    const a = await debtOrder('xoiGa');
    await sql('update customers set merged_into_id = $1 where id = $2', [DUNG, DUNG_B]);
    expect(await sim.debtPayment(DUNG_B, 25_000)).toMatchObject({ status: 'ok' });
    expect(await allocate()).toEqual([{ n: 1 }]);
    expect(await allocated()).toEqual([a.code]);
  });

  it('gặp đơn trả dở ⇒ dừng, không gán gì', async () => {
    await debtOrder('xoiGa');
    expect(await sim.debtPayment(DUNG, 10_000)).toMatchObject({ status: 'ok' });
    await expect(allocate()).rejects.toThrow(/trả dở/);
    expect(await allocated()).toEqual([]);
  });

  it('trả thừa ⇒ dừng', async () => {
    await debtOrder('xoiXeo');
    expect(await sim.debtPayment(DUNG, 20_000)).toMatchObject({ status: 'ok' });
    await expect(allocate()).rejects.toThrow(/trả thừa/);
  });
});

describe('mẫu tin bill nợ (Cài đặt)', () => {
  it('có mẫu mặc định chứa đủ ô; chủ sửa được (có nhật ký); rỗng hoặc quá 500 ký tự bị chặn; tablet không đọc được', async () => {
    const [s] = await sql<{ m: string }>('select debt_bill_message m from settings');
    for (const k of ['{khach}', '{du_no}', '{quan}']) expect(s.m).toContain(k);
    expect((await owner.from('settings').update({ debt_bill_message: 'Gửi {khach}: còn {du_no}' }).eq('id', true)).error).toBeNull();
    expect((await sql('select debt_bill_message m from settings'))[0].m).toBe('Gửi {khach}: còn {du_no}');
    expect(await sql(`select 1 from audit_log where action = 'settings_update' and entity = 'settings'`)).toHaveLength(1);
    for (const bad of ['   ', 'x'.repeat(501)]) {
      expect((await owner.from('settings').update({ debt_bill_message: bad }).eq('id', true)).error, bad.slice(0, 5)).not.toBeNull();
    }
    const tab = await tabletClient(SEED.tablets.A);
    expect((await tab.from('settings').select('debt_bill_message')).data ?? []).toEqual([]);
  });
});
