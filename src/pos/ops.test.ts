import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMBO_XOI_FULL, CHA, TRUNG, XOI_GA } from '@/domain/fixtures';
import { orderTotal } from '@/domain/pricing';
import type { RejectReason } from '@/domain/orderWrite';
import type { OrderItem } from '@/domain/types';
import { CATALOG } from '@/test-utils/tablet';
import { FakeServer } from '@/test-utils/fakeServer';
import { PosNetworkError, type PosBackend } from './backend';
import { debtBook } from './debt';
import { OFFLINE_MESSAGE, Pos, PosError, rejectMessage } from './ops';
import { TabletStore } from './store';

const line = (id = 'l1', qty = 1): OrderItem => ({
  id,
  product_id: COMBO_XOI_FULL.product_id,
  name_snap: 'Xôi gà',
  unit_price_snap: XOI_GA.price,
  qty,
  toppings_snap: [TRUNG, CHA].map((t) => ({ id: t.id, name: t.name, price: t.price, extra_box: t.extra_box_takeaway })),
});
// Mỗi đơn một id dòng (server từ chối id dòng của đơn khác: `item_id_conflict`).
const draft = (over = {}) => ({ dine_type: 'takeaway' as const, items: [line(crypto.randomUUID())], ...over });

let server: FakeServer;
let backend: PosBackend;
let store: TabletStore;
let pos: Pos;

async function boot(withShift = true) {
  store = new TabletStore(backend, { debounceMs: 0, schedule: () => () => undefined });
  pos = new Pos(store, { retryDelaysMs: [0, 0], sleep: async () => undefined });
  store.start('tab-a');
  await store.refresh();
  if (withShift) await pos.openShift({ staff_id: 's1' });
}

beforeEach(() => {
  server = new FakeServer(CATALOG);
  backend = server.device();
});

describe('ca', () => {
  it('mở ca: server ghi ca, store có ca ngay; đã có ca thì không mở nữa', async () => {
    await boot(false);
    const s = await pos.openShift({ staff_id: 's1' });
    expect(s).toMatchObject({ staff_id: 's1', staff_name: 'Lan', open_float: 500_000 });
    expect(store.getSnapshot().open?.shift).toEqual(s);
    await expect(pos.openShift({ staff_id: 's2' })).rejects.toThrow('đang có ca mở');
  });

  it('máy khác đã mở ca (máy này chưa thấy) ⇒ server từ chối, báo rõ, tải lại thấy ca đó', async () => {
    await boot(false);
    server.shifts.push({ id: 'x', tablet_profile_id: 'tab-a', staff_id: 's2', staff_name: 'Mai', opened_at: '', open_boxes: 0, open_plates: 0, open_cans: 0, open_float: 0, count_items: ['cash', 'boxes', 'plates'], status: 'open' });
    await expect(pos.openShift({ staff_id: 's1' })).rejects.toThrow('có thể vừa mở ở máy khác');
    await vi.waitFor(() => expect(store.getSnapshot().open?.shift?.staff_name).toBe('Mai'));
  });

  it('server không trả ca ⇒ tải lại để lấy; vẫn không có thì báo lỗi', async () => {
    await boot(false);
    const push = vi.spyOn(backend, 'push').mockResolvedValueOnce({ status: 'ok' });
    await expect(pos.openShift({ staff_id: 's1' })).rejects.toThrow('Không mở được ca');
    push.mockRestore();
    server.shifts.push({ id: 'y', tablet_profile_id: 'tab-a', staff_id: 's1', staff_name: 'Lan', opened_at: '', open_boxes: 0, open_plates: 0, open_cans: 0, open_float: 0, count_items: ['cash', 'boxes', 'plates'], status: 'open' });
    vi.spyOn(backend, 'push').mockResolvedValueOnce({ status: 'duplicate' });
    store.setShift(null);
    expect(await pos.openShift({ staff_id: 's1' })).toMatchObject({ id: 'y' });
  });

  it('đóng ca: số phải là số nguyên ≥ 0; xong thì store không còn ca', async () => {
    await boot();
    await expect(pos.closeShift({ boxes_left: -1, plates_left: 0, cash_counted: 0 })).rejects.toThrow('Số không hợp lệ: boxes_left');
    await expect(pos.closeShift({ boxes_left: 1, plates_left: 0.5, cash_counted: 0 })).rejects.toThrow('plates_left');
    await pos.closeShift({ boxes_left: 1, plates_left: 2, cash_counted: 3 });
    expect(store.getSnapshot().open?.shift).toBeNull();
    expect(server.ops.at(-1)?.payload).toMatchObject({ boxes_left: 1, plates_left: 2, cash_counted: 3 });
    await expect(pos.closeShift({ boxes_left: 0, plates_left: 0, cash_counted: 0 })).rejects.toThrow('Chưa mở ca');
  });

  it('đóng ca: chỉ gửi và đòi số của các thứ quầy bật đếm (ca chụp lại lúc mở ca)', async () => {
    server.catalog.profile = { ...server.catalog.profile, default_cans: 48, count_items: ['cash', 'cans'] };
    await boot();
    expect(store.getSnapshot().open?.shift).toMatchObject({ open_cans: 48, count_items: ['cash', 'cans'] });
    await expect(pos.closeShift({ cash_counted: 0 })).rejects.toThrow('Số không hợp lệ: cans_left');
    await pos.closeShift({ cans_left: 40, cash_counted: 100, boxes_left: 9 });
    expect(server.ops.at(-1)?.payload).toEqual({ shift_id: expect.any(String), cans_left: 40, cash_counted: 100 });
  });
});

describe('đơn', () => {
  it('tạo đơn: server cấp mã + số thứ tự; không gửi giờ máy; kiểm món tại máy', async () => {
    await boot();
    await expect(pos.createOrder(draft({ items: [] }))).rejects.toThrow('Đơn chưa có món');
    await expect(pos.createOrder(draft({ items: [line('l1', 0)] }))).rejects.toThrow();
    const o = await pos.createOrder(draft({ label: '  bàn 1 ', table_no: ' ', dine_type: 'delivery', address: ' 12 Lê Lợi ' }));
    expect(o).toMatchObject({ device_seq: 1, label: 'bàn 1', table_no: null, address: '12 Lê Lợi', total: 39_000, status: 'open' });
    expect(o.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ][0-9]{2}$/);
    expect(server.ops.at(-1)).not.toHaveProperty('performed_at');
    expect(store.getSnapshot().open?.orders).toEqual([o]);
    const o2 = await pos.createOrder(draft());
    expect(o2.device_seq).toBe(2);
    expect(o2.address).toBeNull();
  });

  it('sửa đơn: tổng tính lại, đổi loại đơn thì địa chỉ theo; đơn không còn mở thì báo', async () => {
    await boot();
    const o = await pos.createOrder(draft({ dine_type: 'delivery', address: 'A' }));
    const u = await pos.updateOrder(o.id, { items: [line('l1', 2)], label: ' x ', table_no: ' 3 ' });
    expect(u).toMatchObject({ total: 78_000, label: 'x', table_no: '3', address: 'A' });
    const u2 = await pos.updateOrder(o.id, { dine_type: 'takeaway' });
    expect(u2.address).toBeNull();
    await expect(pos.updateOrder(o.id, { items: [] })).rejects.toThrow('Đơn chưa có món');
    await expect(pos.updateOrder('nope', {})).rejects.toThrow('Đơn không còn mở');
  });

  it('ra món: đã ra món thì báo; máy khác vừa ra món ⇒ không phải lỗi', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    expect((await pos.serveOrder(o.id)).status).toBe('served');
    await expect(pos.serveOrder(o.id)).rejects.toThrow('Đơn đã ra món');
    const o2 = await pos.createOrder(draft());
    Object.assign(server.order(o2.id)!, { status: 'served' }); // máy khác, chưa báo về
    expect((await pos.serveOrder(o2.id)).status).toBe('served');
    // Đơn biến mất hẳn sau khi tải lại ⇒ trả bản đã ra món
    const o3 = await pos.createOrder(draft());
    Object.assign(server.order(o3.id)!, { status: 'served' });
    vi.spyOn(backend, 'loadOpenState').mockResolvedValueOnce({ shift: store.getSnapshot().open!.shift, orders: [] });
    expect(await pos.serveOrder(o3.id)).toMatchObject({ id: o3.id, status: 'served' });
  });

  it('xóa đơn: gửi lý do + trạng thái lúc xóa, đơn rời hàng đợi', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    await pos.deleteOrder(o.id, 'mistake');
    expect(server.ops.at(-1)?.payload).toMatchObject({ reason: 'mistake', status_before: 'open' });
    expect(store.getSnapshot().open?.orders).toEqual([]);
  });

  it('server không trả đơn ⇒ tải lại để lấy; không thấy ⇒ báo đơn không còn mở', async () => {
    await boot();
    vi.spyOn(backend, 'push').mockResolvedValueOnce({ status: 'ok' });
    await expect(pos.createOrder(draft())).rejects.toThrow('Đơn không còn mở');
    const o = await pos.createOrder(draft());
    vi.spyOn(backend, 'push').mockResolvedValueOnce({ status: 'ok' });
    expect((await pos.updateOrder(o.id, { label: 'z' })).id).toBe(o.id);
  });
});

describe('ship hai kiểu', () => {
  const ship = (over = {}) => draft({ dine_type: 'delivery' as const, address: '12 Lê Lợi', ...over });

  it('shipper ngoài: gửi kiểu + payout, tổng không cộng payout; thiếu payout ⇒ báo ngay; quán ship / mang về ⇒ shop / 0', async () => {
    await boot();
    await expect(pos.createOrder(ship({ ship_mode: 'external', ship_fee: 5000 }))).rejects.toThrow('Chưa chọn tiền trả shipper');
    const o = await pos.createOrder(ship({ ship_mode: 'external', ship_fee: 5000, ship_payout: 10000 }));
    const sent = server.lastOp('create_order').payload.order;
    expect(sent).toMatchObject({ ship_mode: 'external', ship_payout: 10000, ship_fee: 5000, total: orderTotal([line()]) + 5000 });
    expect(o).toMatchObject({ ship_mode: 'external', ship_payout: 10000 });

    const shop = await pos.createOrder(ship({ ship_mode: 'shop', ship_payout: 10000 }));
    expect(shop).toMatchObject({ ship_mode: 'shop', ship_payout: 0 });
    const take = await pos.createOrder(draft({ ship_mode: 'external', ship_payout: 10000 }));
    expect(take).toMatchObject({ ship_mode: 'shop', ship_payout: 0 });

    // Sửa: không gửi kiểu ⇒ giữ kiểu cũ; đổi sang mang về ⇒ shop / 0.
    const u = await pos.updateOrder(o.id, { ship_payout: 15000 });
    expect(u).toMatchObject({ ship_mode: 'external', ship_payout: 15000 });
    expect(server.ops.at(-1)!.payload).toMatchObject({ ship_mode: 'external', ship_payout: 15000 });
    await expect(pos.updateOrder(o.id, { ship_payout: 0 })).rejects.toThrow('Chưa chọn tiền trả shipper');
    expect(await pos.updateOrder(o.id, { dine_type: 'takeaway' })).toMatchObject({ ship_mode: 'shop', ship_payout: 0, ship_fee: 0 });
  });

  it('server từ chối payout sai ⇒ thông điệp tiếng Việt', () => {
    expect(rejectMessage('bad_ship_payout')).toBe('Chưa chọn tiền trả shipper');
    expect(rejectMessage('bad_ship_mode')).toBe('Kiểu ship không hợp lệ');
  });

  it('mặc định theo ca: hỏi server (đơn đã thanh toán vẫn tính); lưu đơn ship ⇒ nhớ ngay; mất mạng ⇒ bản đã biết', async () => {
    await boot();
    expect(await pos.shipDefaults()).toBeNull();
    const o = await pos.createOrder(ship({ ship_mode: 'external', ship_fee: 5000, ship_payout: 10000 }));
    expect(pos.cachedShipDefaults()).toEqual({ ship_mode: 'external', ship_fee: 5000, ship_payout: 10000 });
    await pos.updateOrder(o.id, { ship_payout: 20000 });
    expect(pos.cachedShipDefaults()).toMatchObject({ ship_payout: 20000 });
    await pos.payOrder(o.id, { method: 'transfer' });
    expect(await pos.shipDefaults()).toEqual({ ship_mode: 'external', ship_fee: 5000, ship_payout: 20000 });

    // Máy khác cùng quầy tạo đơn quán ship ⇒ lần hỏi sau thấy luôn.
    const other = new Pos(new TabletStore(server.device(), { debounceMs: 0, schedule: () => () => undefined }));
    const otherStore = (other as unknown as { store: TabletStore }).store;
    otherStore.start('tab-a');
    await otherStore.refresh();
    await other.createOrder(ship({ ship_fee: 15000 }));
    // Sửa đơn cũ hơn ⇒ mặc định đã biết không đổi.
    expect(pos.cachedShipDefaults()).toMatchObject({ ship_mode: 'external' });
    expect(await pos.shipDefaults()).toEqual({ ship_mode: 'shop', ship_fee: 15000, ship_payout: 0 });

    server.offline = true;
    expect(await pos.shipDefaults()).toEqual({ ship_mode: 'shop', ship_fee: 15000, ship_payout: 0 });
    server.offline = false;
    pos.reset();
    expect(pos.cachedShipDefaults()).toBeNull();
  });

  it('chưa mở ca ⇒ không có mặc định', async () => {
    await boot(false);
    expect(await pos.shipDefaults()).toBeNull();
    expect(pos.cachedShipDefaults()).toBeNull();
  });
});

describe('thanh toán & nợ', () => {
  it('tiền mặt thiếu ⇒ báo tại máy; đủ ⇒ đơn rời hàng đợi', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    await expect(pos.payOrder(o.id, { method: 'cash', cash_given: 10_000 })).rejects.toThrow('chưa đủ tiền');
    await pos.payOrder(o.id, { method: 'cash', cash_given: 50_000 });
    expect(server.order(o.id)).toMatchObject({ status: 'paid', cash_given: 50_000 });
    expect(store.getSnapshot().open?.orders).toEqual([]);
  });

  it('ghi nợ: cần tên; khách mới được tạo, dư nợ có ngay', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    await expect(pos.payOrder(o.id, { method: 'debt', customer: { name: ' ' } })).rejects.toThrow('Cần tên khách');
    await pos.payOrder(o.id, { method: 'debt', customer: { name: ' Hùng ', description: ' ', phone: ' 09 ' } });
    const c = server.lastOp('pay_order').payload.customer!;
    expect(c).toMatchObject({ is_new: true, name: 'Hùng', description: null, phone: '09' });
    expect(debtBook(store.getSnapshot().catalog).balance(c.id)).toBe(39_000);
  });

  it('thu nợ: số tiền phải dương; dư nợ giảm ngay', async () => {
    await boot();
    await expect(pos.recordDebtPayment({ customer_id: 'c-pb', amount: 0, method: 'cash' })).rejects.toThrow('Số tiền không hợp lệ');
    await pos.recordDebtPayment({ customer_id: 'c-pb', amount: 20_000, method: 'transfer' });
    expect(debtBook(store.getSnapshot().catalog).balance('c-pb')).toBe(100_000);
  });
});

describe('server giả: chủ thu nợ theo đơn', () => {
  async function debtOrders(n: number) {
    await boot();
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const o = await pos.createOrder(draft());
      await pos.payOrder(o.id, { method: 'debt', customer: { id: 'c-gv', name: 'Dũng', description: 'giáo viên' } });
      ids.push(o.id);
    }
    return ids;
  }

  it('trả đơn mới khi đơn cũ chưa trả; số tiền = tổng đơn; dư nợ trên tablet giảm; gửi lại cùng mã ⇒ kết quả cũ', async () => {
    const [old, fresh] = await debtOrders(2);
    const r = server.ownerDebtPayment({ id: 'p1', customer_id: 'c-gv', order_ids: [fresh], method: 'cash' });
    expect(r).toEqual({ id: 'p1', amount: 39_000, order_codes: [server.order(fresh)!.code], balance: 39_000 });
    expect(server.debtPaymentOrders).toEqual([{ payment_id: 'p1', order_id: fresh, amount: 39_000 }]);
    await store.refresh();
    expect(debtBook(store.getSnapshot().catalog).balance('c-gv')).toBe(39_000);
    expect(server.ownerDebtPayment({ id: 'p1', customer_id: 'c-gv', order_ids: [fresh], method: 'cash' })).toEqual(r);
    expect(() => server.ownerDebtPayment({ id: 'p1', customer_id: 'c-gv', order_ids: [old], method: 'cash' })).toThrow('Mã lần thu đã dùng');
    expect(server.debtPayments).toHaveLength(1);
  });

  it('từ chối: chưa chọn đơn, đơn đã trả, đơn của khách khác, đơn không phải nợ / không tồn tại', async () => {
    const [a] = await debtOrders(1);
    const cash = await pos.createOrder(draft());
    await pos.payOrder(cash.id, { method: 'transfer' });
    const pay = (order_ids: string[], customer_id = 'c-gv') => () => server.ownerDebtPayment({ customer_id, order_ids, method: 'transfer' });
    expect(pay([])).toThrow('Chọn ít nhất một đơn');
    expect(pay(['nope'])).toThrow('Có đơn không tồn tại');
    expect(pay([a], 'c-pb')).toThrow(`Đơn ${server.order(a)!.code} không phải khoản nợ của khách này`);
    expect(pay([cash.id])).toThrow('không phải khoản nợ');
    expect(pay([a], 'nobody')).toThrow('Không có khách');
    pay([a])();
    expect(pay([a])).toThrow(`Đơn ${server.order(a)!.code} đã được trả`);
  });
});

describe('gửi lên server', () => {
  it('lỗi mạng ⇒ gửi lại cùng op_id; vẫn lỗi ⇒ báo mất kết nối, store "offline"', async () => {
    await boot();
    const push = vi.spyOn(backend, 'push');
    push.mockRejectedValueOnce(new PosNetworkError('x'));
    const o = await pos.createOrder(draft());
    expect(push.mock.calls[0][0].op_id).toBe(push.mock.calls[1][0].op_id);
    expect(server.openOrders()).toHaveLength(1);

    server.offline = true;
    await expect(pos.payOrder(o.id, { method: 'transfer' })).rejects.toThrow(OFFLINE_MESSAGE);
    expect(store.getSnapshot().conn).toBe('offline');
    expect(push).toHaveBeenCalledTimes(2 + 3);
  });

  /** Lần gửi đầu: server ghi nhưng phản hồi mất; các lần gửi lại tự động cũng lỗi mạng. */
  function loseResponse() {
    const orig = backend.push;
    return vi
      .spyOn(backend, 'push')
      .mockImplementationOnce(async (op) => {
        await orig(op);
        throw new PosNetworkError('lost');
      })
      .mockRejectedValueOnce(new PosNetworkError('x'))
      .mockRejectedValueOnce(new PosNetworkError('x'));
  }
  const opIds = (push: ReturnType<typeof loseResponse>, kind: string) =>
    new Set(push.mock.calls.filter((c) => c[0].kind === kind).map((c) => c[0].op_id));

  it('server đã ghi nhưng mất phản hồi ⇒ bấm lại đúng thao tác đó dùng lại op_id: không tạo đơn / thu nợ hai lần', async () => {
    await boot();
    let push = loseResponse();
    const same = draft({ id: 'o-1' });
    await expect(pos.createOrder(same)).rejects.toThrow(OFFLINE_MESSAGE);
    const o = await pos.createOrder(same);
    expect(opIds(push, 'create_order').size).toBe(1);
    expect(o).toMatchObject({ id: 'o-1', device_seq: 1 });
    expect(server.openOrders()).toHaveLength(1);
    push.mockRestore();

    push = loseResponse();
    await expect(pos.recordDebtPayment({ customer_id: 'c-pb', amount: 1000, method: 'cash' })).rejects.toThrow(OFFLINE_MESSAGE);
    const id = await pos.recordDebtPayment({ customer_id: 'c-pb', amount: 1000, method: 'cash' });
    expect(opIds(push, 'debt_payment').size).toBe(1);
    expect(server.ops.filter((x) => x.kind === 'debt_payment').map((x) => x.entity_id)).toEqual([id]);
    expect(server.catalog.balances['c-pb']).toBe(119_000);
    push.mockRestore();
    // Thao tác khác (số tiền khác) ⇒ id mới
    expect(await pos.recordDebtPayment({ customer_id: 'c-pb', amount: 2000, method: 'cash' })).not.toBe(id);
  });

  it('ghi nợ cho khách mới, gửi lỗi rồi bấm lại ⇒ cùng op, cùng id khách mới (không tạo hai khách)', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    const push = vi.spyOn(backend, 'push');
    server.offline = true;
    await expect(pos.payOrder(o.id, { method: 'debt', customer: { name: 'Hùng' } })).rejects.toThrow(OFFLINE_MESSAGE);
    server.offline = false;
    await pos.payOrder(o.id, { method: 'debt', customer: { name: 'Hùng' } });
    const pays = push.mock.calls.filter((c) => c[0].kind === 'pay_order').map((c) => c[0]);
    expect(new Set(pays.map((x) => x.op_id)).size).toBe(1);
    expect(server.catalog.customers.filter((c) => c.name === 'Hùng')).toHaveLength(1);
  });

  it('bấm lại nhưng nội dung đã đổi ⇒ op mới (không lấy kết quả cũ)', async () => {
    await boot();
    const o = await pos.createOrder(draft());
    const push = loseResponse();
    await expect(pos.updateOrder(o.id, { label: 'a' })).rejects.toThrow(OFFLINE_MESSAGE);
    push.mockRestore();
    await pos.updateOrder(o.id, { label: 'b' });
    expect(server.ops.filter((x) => x.kind === 'update_order').map((x) => x.payload.label)).toEqual(['a', 'b']);
  });

  it('server từ chối ⇒ thông điệp dễ hiểu kèm lý do; lỗi không phải lỗi mạng ⇒ ném nguyên', async () => {
    await boot();
    vi.spyOn(backend, 'push').mockResolvedValueOnce({ status: 'rejected', reason: 'price_mismatch' });
    const err = await pos.createOrder(draft()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PosError);
    expect(err).toMatchObject({ reason: 'price_mismatch', message: 'Giá món vừa được chủ thay đổi. Kiểm tra lại đơn.' });
    vi.spyOn(backend, 'push').mockRejectedValueOnce(new TypeError('bug'));
    await expect(pos.createOrder(draft())).rejects.toThrow('bug');
    // Server mới hơn có thể trả mã chưa có trong danh mục.
    expect(rejectMessage('weird' as RejectReason)).toBe('Máy chủ từ chối thao tác (weird).');
  });

  it('chưa mở ca / đơn không có ⇒ báo tại máy, không gửi', async () => {
    await boot(false);
    const push = vi.spyOn(backend, 'push');
    await expect(pos.createOrder(draft())).rejects.toThrow('Chưa mở ca');
    await expect(pos.recordDebtPayment({ customer_id: 'c', amount: 1, method: 'cash' })).rejects.toThrow('Chưa mở ca');
    await pos.openShift({ staff_id: 's1' });
    await expect(pos.payOrder('nope', { method: 'transfer' })).rejects.toThrow('Đơn không còn mở');
    await expect(pos.deleteOrder('nope', 'other')).rejects.toThrow('Đơn không còn mở');
    expect(push).toHaveBeenCalledTimes(1);
    pos.reset();
  });

  it('mặc định chờ thật giữa các lần gửi lại', async () => {
    store = new TabletStore(backend);
    const p = new Pos(store);
    expect(p.retryDelaysMs).toEqual([400, 1500]);
    vi.useFakeTimers();
    const done = p.sleep(400);
    vi.advanceTimersByTime(400);
    await done;
    vi.useRealTimers();
  });
});

describe('debtBook', () => {
  it('bỏ khách bị gộp; dư nợ theo khách gốc; không có danh mục ⇒ sổ rỗng', () => {
    const book = debtBook({
      customers: [
        { id: 'a', name: 'A', description: null, phone: null, address: null, merged_into_id: null, hidden_at: null },
        { id: 'b', name: 'B', description: null, phone: null, address: null, merged_into_id: 'a', hidden_at: null },
      ],
      balances: { a: 5000 },
    });
    expect(book.customers.map((c) => c.id)).toEqual(['a']);
    expect(book.balance('b')).toBe(5000);
    expect(book.balance('zzz')).toBe(0);
    expect(debtBook(undefined).customers).toEqual([]);
  });
});

describe('khách ẩn (server giả theo trigger `unhide_customer`)', () => {
  const hide = (id: string) => {
    server.catalog.customers.find((c) => c.id === id)!.hidden_at = '2026-12-15T03:00:00Z';
  };
  const hiddenAt = (id: string) => server.catalog.customers.find((c) => c.id === id)!.hidden_at;
  const ship = { dine_type: 'delivery' as const, address: '5 Hai Bà Trưng' };

  it('đơn mới hoặc đơn vừa gắn khách ẩn ⇒ khách tự hiện lại', async () => {
    await boot();
    hide('c-gv');
    await pos.createOrder(draft({ ...ship, customer: { id: 'c-gv' } }));
    expect(hiddenAt('c-gv')).toBeNull();
    const o = await pos.createOrder(draft({ ...ship }));
    hide('c-gv');
    await pos.updateOrder(o.id, { customer: { id: 'c-gv', name: 'Dũng', description: 'giáo viên' } });
    expect(hiddenAt('c-gv')).toBeNull();
  });

  it('sửa thứ khác hoặc thu tiền mặt đơn cũ ⇒ vẫn ẩn; ghi nợ ⇒ hiện lại', async () => {
    await boot();
    const a = await pos.createOrder(draft({ ...ship, customer: { id: 'c-gv' } }));
    const b = await pos.createOrder(draft({ ...ship, customer: { id: 'c-gv' } }));
    hide('c-gv');
    await pos.updateOrder(a.id, { label: 'gọi trước khi giao' });
    await pos.payOrder(a.id, { method: 'transfer' });
    expect(hiddenAt('c-gv')).not.toBeNull();
    await pos.payOrder(b.id, { method: 'debt', customer: { id: 'c-gv', name: 'Dũng' } });
    expect(hiddenAt('c-gv')).toBeNull();
  });
});

describe('khoản chi', () => {
  it('ghi: kiểm tại máy (số tiền chẵn nghìn, ghi chú bắt buộc), ghi chú làm sạch, vào danh sách của ca ngay', async () => {
    await boot();
    await expect(pos.createExpense({ amount: 7_500, note: 'mua đá' })).rejects.toThrow('lớn hơn 0');
    await expect(pos.createExpense({ amount: null, note: 'mua đá' })).rejects.toMatchObject({ reason: 'bad_expense_amount' });
    await expect(pos.createExpense({ amount: 20_000, note: '   ' })).rejects.toThrow('Cần ghi chú');
    expect(server.kinds).not.toContain('create_expense');
    const e = await pos.createExpense({ amount: 20_000, note: '  mua   đá ' });
    expect(e).toMatchObject({ amount: 20_000, note: 'mua đá', actor_kind: 'staff', voided_at: null });
    expect(server.ops.at(-1)?.payload).toEqual({ id: e.id, shift_id: store.getSnapshot().open?.shift?.id, amount: 20_000, note: 'mua đá' });
    expect(store.getSnapshot().open?.expenses).toEqual([e]);
  });

  it('mất phản hồi rồi bấm lại ⇒ cùng op / cùng id, server chỉ ghi một lần', async () => {
    await boot();
    // Mất phản hồi: lần thử lại tự động gửi đúng op cũ ⇒ server trả "duplicate" kèm khoản đã ghi.
    server.dropNextResponse = true;
    const first = await pos.createExpense({ amount: 20_000, note: 'mua đá' });
    expect(server.expenses).toHaveLength(1);
    expect(first.id).toBe(server.expenses[0].id);
    // Mất mạng hẳn ⇒ báo lỗi; bấm lại khi có mạng ⇒ cùng id, không ghi hai lần.
    const push = vi.spyOn(backend, 'push').mockImplementation(async (op) => {
      await server.device().push(op);
      throw new PosNetworkError('Failed to fetch');
    });
    await expect(pos.createExpense({ amount: 30_000, note: 'mua ga' })).rejects.toThrow(OFFLINE_MESSAGE);
    push.mockRestore();
    const again = await pos.createExpense({ amount: 30_000, note: 'mua ga' });
    expect(server.expenses).toHaveLength(2);
    expect(again.id).toBe(server.expenses[1].id);
  });

  it('hủy: khoản mình ghi ⇒ gạch ngay; khoản chủ ghi ⇒ server từ chối, báo rõ', async () => {
    await boot();
    const e = await pos.createExpense({ amount: 20_000, note: 'mua đá' });
    const v = await pos.voidExpense(e.id);
    expect(v.voided_at).not.toBeNull();
    expect(store.getSnapshot().open?.expenses?.[0].voided_at).toBe(v.voided_at);
    const o = server.ownerExpense(10_000, 'mua chanh');
    await expect(pos.voidExpense(o.id)).rejects.toThrow('Không hủy được');
  });

  it('server không trả khoản chi ⇒ tải lại để lấy; không thấy ⇒ báo ca đã đóng', async () => {
    await boot();
    const push = vi.spyOn(backend, 'push');
    push.mockImplementationOnce(async (op) => {
      await server.device().push(op);
      return { status: 'ok' };
    });
    const e = await pos.createExpense({ amount: 20_000, note: 'mua đá' });
    expect(e.note).toBe('mua đá');
    push.mockResolvedValueOnce({ status: 'ok' });
    await expect(pos.voidExpense('khong-co')).rejects.toThrow('Ca đã đóng');
    push.mockRestore();
  });

  it('ghi chú gần đây: lấy từ server; lỗi mạng ⇒ rỗng', async () => {
    await boot();
    await pos.createExpense({ amount: 20_000, note: 'mua đá' });
    await pos.createExpense({ amount: 30_000, note: 'mua ga' });
    await pos.createExpense({ amount: 5_000, note: 'Mua đá' });
    expect(await pos.recentExpenseNotes()).toEqual(['Mua đá', 'mua ga']);
    server.offline = true;
    expect(await pos.recentExpenseNotes()).toEqual([]);
  });
});
