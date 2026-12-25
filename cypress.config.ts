import { defineConfig } from 'cypress';
import { clearProductImages, ownerClient, resetDb, sql, tabletClient, withPg } from './tests/support/db';
import { ENV } from './tests/support/env';
import type { OrderItem } from '@/domain/types';
import { TabletSim, debtCustomer, item, push, wire } from './tests/support/ops';
import { SEED } from './tests/support/seed-ids';
import { telegramClear, telegramMessages, waitForMessage } from './tests/support/telegram';

// Trạng thái kịch bản G32 giữa các task (tablet giả lập phía server).
let g32: { sim: TabletSim; orderId: string; line: OrderItem } | null = null;

type TabletKey = keyof typeof SEED.tablets;
type ProductKey = keyof typeof SEED.products;
type ToppingKey = keyof typeof SEED.toppings;

// Tablet giả lập phía server, giữ qua các task trong một kịch bản (cùng ca qua các task). Xóa khi db:reset.
const sims = new Map<TabletKey, TabletSim>();
async function simFor(tablet: TabletKey): Promise<TabletSim> {
  let sim = sims.get(tablet);
  if (!sim) {
    sim = new TabletSim(await tabletClient(SEED.tablets[tablet]), SEED.tablets[tablet]);
    sims.set(tablet, sim);
  }
  return sim;
}

function ok(what: string, r: { status: string }) {
  if (r.status !== 'ok') throw new Error(`${what}: ${JSON.stringify(r)}`);
}

interface SellArgs {
  tablet: TabletKey;
  product: ProductKey;
  toppings?: ToppingKey[];
  qty?: number;
  dine_type?: 'dinein' | 'takeaway';
  /** Không có ⇒ đơn để mở. */
  method?: 'cash' | 'transfer' | 'debt';
  customer?: keyof typeof SEED.customers;
}

/** Tạo (và thu tiền) một đơn trên tablet giả lập. Trả id, mã, tổng. */
async function simSell(a: SellArgs) {
  const sim = await simFor(a.tablet);
  const extra = a.dine_type ? { dine_type: a.dine_type } : {};
  const o = await sim.createOrder([item(a.product, a.toppings ?? [], a.qty ?? 1)], extra);
  ok('tạo đơn', o.result);
  if (a.method) {
    const customer = a.customer ? { customer: debtCustomer(SEED.customers[a.customer], 'Dũng') } : {};
    ok('thanh toán', await sim.pay(o.id, o.total, a.method, customer));
  }
  // Mã đơn do server cấp (mã máy gửi lên bị bỏ qua).
  return { id: o.id, total: o.total, code: o.result.order!.code };
}

export default defineConfig({
  e2e: {
    baseUrl: 'http://localhost:4173',
    viewportWidth: 1280,
    viewportHeight: 800,
    video: true,
    screenshotOnRunFailure: true,
    specPattern: 'cypress/e2e/**/*.cy.ts',
    setupNodeEvents(on, config) {
      // Chỉ URL + anon key (công khai, đã có trong bundle) cho cy.request; service key không ra khỏi Node.
      config.env.SUPABASE_URL = ENV.url;
      config.env.SUPABASE_ANON_KEY = ENV.anonKey;

      on('task', {
        'db:reset': async () => {
          await Promise.all([resetDb(), clearProductImages()]);
          sims.clear();
          return null;
        },
        /** Tablet giả lập mở ca. Trả id ca. */
        'sim:openShift': async ({ tablet, staff }: { tablet: TabletKey; staff: keyof typeof SEED.staff }) => {
          const sim = await simFor(tablet);
          ok('mở ca', await sim.openShift(staff));
          return sim.shiftId;
        },
        'sim:sell': (a: SellArgs) => simSell(a),
        /**
         * Máy thứ hai của cùng quầy (phiên tablet riêng, giả lập phía server) tạo một đơn ship 1 Xôi gà vào ca đang mở
         * rồi (nếu có `method`) thu tiền. Trả id.
         */
        'sim:shipOrder': async (a: { tablet: TabletKey; mode: 'shop' | 'external'; fee: number; payout?: number; method?: 'cash' | 'transfer' }) => {
          const sim = await simFor(a.tablet);
          const [s] = await sql<{ id: string }>("select id from shifts where tablet_profile_id = $1 and status = 'open'", [SEED.tablets[a.tablet]]);
          if (!s) throw new Error('không có ca đang mở');
          sim.shiftId = s.id;
          const total = 25_000 + a.fee;
          // Ca do máy thật mở theo giờ thật ⇒ thao tác của máy giả cũng ghi giờ thật (đồng hồ của TabletSim đi sau).
          const o = sim.createOrderOp([item('xoiGa')], {
            dine_type: 'delivery', address: '9 Pasteur', ship_mode: a.mode, ship_fee: a.fee, ship_payout: a.payout ?? 0, total,
          });
          o.op.performed_at = new Date().toISOString();
          ok('tạo đơn ship', await push(sim.c, o.op));
          if (a.method) {
            const payOp = wire('pay_order', o.id, { order_id: o.id, paid_shift_id: s.id, method: a.method, cash_given: a.method === 'cash' ? total : null, total, customer: null }, new Date().toISOString());
            ok('thanh toán', await push(sim.c, payOp));
          }
          return o.id;
        },
        /**
         * Máy thứ hai của cùng quầy tạo một đơn để mở (chưa thu) nhiều dòng vào ca đang mở. Dòng có topping được
         * (như đơn cũ trước khi bỏ bảng topping): màn bán chỉ thêm được món không topping. Trả id.
         */
        'sim:openOrder': async (a: { tablet: TabletKey; lines: Array<{ product: ProductKey; toppings?: ToppingKey[] }> }) => {
          const sim = await simFor(a.tablet);
          const [s] = await sql<{ id: string }>("select id from shifts where tablet_profile_id = $1 and status = 'open'", [SEED.tablets[a.tablet]]);
          if (!s) throw new Error('không có ca đang mở');
          sim.shiftId = s.id;
          const o = sim.createOrderOp(a.lines.map((l) => item(l.product, l.toppings ?? [])));
          o.op.performed_at = new Date().toISOString();
          ok('tạo đơn', await push(sim.c, o.op));
          return o.id;
        },
        /** Mặc định đơn ship của ca đang mở, hỏi bằng một phiên tablet khác của cùng quầy (RPC `shift_ship_defaults`). */
        'sim:shipDefaults': async (tablet: TabletKey) => {
          const [s] = await sql<{ id: string }>("select id from shifts where tablet_profile_id = $1 and status = 'open'", [SEED.tablets[tablet]]);
          const c = await tabletClient(SEED.tablets[tablet]);
          const { data, error } = await c.rpc('shift_ship_defaults', { p_shift: s.id });
          if (error) throw new Error(error.message);
          return data;
        },
        /** Đóng ca hiện tại của tablet giả lập. Trả id ca. */
        'sim:close': async ({ tablet, boxes, plates, cash }: { tablet: TabletKey; boxes: number; plates: number; cash: number }) => {
          const sim = await simFor(tablet);
          ok('đóng ca', await sim.closeShift(boxes, plates, cash));
          return sim.shiftId;
        },
        /**
         * G35 / G36: hôm nay
         * - Lan (Tablet A): TM 25.000, CK 15.000 (sửa 2 → 1 phần trước khi thu), Nợ 20.000; 1 đơn xóa sau khi ra món
         * - Mai (Tablet B): CK 30.000; 1 đơn sửa 2 lần rồi xóa (bấm nhầm)
         * - Hùng: không bán
         */
        'scenario:staffReport': async () => {
          const a = await simFor('A');
          const b = await simFor('B');
          ok('mở ca A', await a.openShift('Lan'));
          ok('mở ca B', await b.openShift('Mai'));
          const cash = await simSell({ tablet: 'A', product: 'xoiGa', method: 'cash' });
          const tr = await simSell({ tablet: 'A', product: 'xoiXeo', qty: 2 });
          ok('sửa', await a.update(tr.id, [item('xoiXeo')]));
          ok('thu CK', await a.pay(tr.id, 15_000, 'transfer'));
          const debt = await simSell({ tablet: 'A', product: 'xoiPate', method: 'debt', customer: 'dungGv' });
          const del = await simSell({ tablet: 'A', product: 'xoiGa' });
          ok('ra món', await a.serve(del.id));
          ok('xóa', await a.del(del.id, 'customer_left'));

          const bTr = await simSell({ tablet: 'B', product: 'xoiTc', method: 'transfer' });
          const bDel = await simSell({ tablet: 'B', product: 'xoiXeo', qty: 3 });
          ok('sửa 1', await b.update(bDel.id, [item('xoiXeo', [], 2)]));
          ok('sửa 2', await b.update(bDel.id, [item('xoiXeo', [], 1)]));
          ok('xóa B', await b.del(bDel.id, 'mistake'));
          return { cash: cash.id, tr: tr.id, debt: debt.id, del: del.id, bTr: bTr.id, bDel: bDel.id };
        },
        'telegram:clear': async () => {
          await telegramClear();
          return null;
        },
        'telegram:messages': () => telegramMessages(),
        /** Chờ tới khi có tin chứa đoạn chữ (pg_net + Edge Function chạy bất đồng bộ). */
        'telegram:waitFor': (text: string) => waitForMessage((m) => m.text.includes(text)),
        /** Dữ liệu phía server cho kịch bản gọi API trực tiếp: 1 đơn mở, 1 đơn đã thanh toán, 1 đơn đã xóa. */
        'scenario:tabletOrders': async (tablet: keyof typeof SEED.tablets) => {
          const sim = new TabletSim(await tabletClient(SEED.tablets[tablet]), SEED.tablets[tablet]);
          await sim.openShift('Lan');
          const open = await sim.createOrder([item('xoiGa')]);
          const paid = await sim.createOrder([item('xoiXeo')]);
          const deleted = await sim.createOrder([item('xoiPate')]);
          await sim.pay(paid.id, paid.total);
          await sim.del(deleted.id);
          return { open: open.id, paid: paid.id, deleted: deleted.id };
        },
        /** G32: tablet A có một đơn đang mở (1 Xôi gà, giá lúc tạo 25.000). */
        'g32:openOrder': async () => {
          const sim = new TabletSim(await tabletClient(SEED.tablets.A), SEED.tablets.A);
          await sim.openShift('Lan');
          const line = item('xoiGa');
          const o = await sim.createOrder([line]);
          if (o.result.status !== 'ok') throw new Error(`tạo đơn: ${JSON.stringify(o.result)}`);
          g32 = { sim, orderId: o.id, line };
          return o.id;
        },
        /** G32 sau khi chủ đổi giá: đơn đang mở giữ giá cũ, đơn mới phải dùng giá mới. */
        'g32:afterPriceChange': async (newPrice: number) => {
          if (!g32) throw new Error('chưa chạy g32:openOrder');
          const { sim, orderId, line } = g32;
          const [snap] = await sql<{ unit_price_snap: number }>(
            'select unit_price_snap from order_items where order_id = $1 and removed_at is null',
            [orderId],
          );
          const editOld = await sim.update(orderId, [{ ...line, qty: 2 }]);
          const [edited] = await sql<{ total: number }>('select total from orders where id = $1', [orderId]);
          const late = sim.createOrderOp([item('xoiGa')]);
          late.op.performed_at = new Date().toISOString();
          const newWithOldPrice = await push(sim.c, late.op);
          const newWithNewPrice = await sim.createOrder([{ ...item('xoiGa'), unit_price_snap: newPrice }]);
          return {
            openSnap: snap.unit_price_snap,
            editOld: editOld.status,
            editedTotal: edited.total,
            newWithOldPrice: newWithOldPrice.status,
            newWithNewPrice: newWithNewPrice.result.status,
          };
        },
        /** Các ca của tablet trên server (cũ trước), kèm tên nhân viên. */
        /** Lùi giờ tạo đơn trên server (theo nhãn đơn, số phút trước bây giờ): giờ tạo đơn là giờ server. */
        'db:ageOrders': async (ages: Record<string, number>) => {
          for (const [label, mins] of Object.entries(ages)) {
            await sql('update orders set created_at = now() - make_interval(mins => $2) where label = $1', [label, mins]);
          }
          return null;
        },
        'db:shifts': (tablet: keyof typeof SEED.tablets) =>
          sql(
            `select s.id, st.name as staff_name, s.status, s.open_boxes, s.open_plates, s.open_float,
                    s.close_boxes_left, s.close_plates_left, s.close_cash_counted,
                    s.open_cans, s.close_cans_left, s.count_items
               from shifts s join staff st on st.id = s.staff_id
              where s.tablet_profile_id = $1 order by s.opened_at`,
            [SEED.tablets[tablet]],
          ),
        /** Số mặc định đầu ca của hồ sơ tablet. */
        'db:profileDefaults': async (tablet: keyof typeof SEED.tablets) => {
          const [r] = await sql('select default_boxes, default_plates, default_float from tablet_profiles where id = $1', [SEED.tablets[tablet]]);
          return r;
        },
        /** Đơn của tablet trên server (theo device_seq), kèm dòng đơn còn hiệu lực. */
        /** Lệnh in (SPEC 12): mới nhất sau cùng. */
        'print:jobs': () =>
          sql(
            `select j.id, j.kind, j.source, j.status, j.error, o.code order_code, t.name tablet_name, j.detail
               from print_jobs j left join orders o on o.id = j.order_id join tablet_profiles t on t.id = j.tablet_profile_id
              order by j.created_at`,
          ),
        /** Tắt / bật công tắc in tự động của quầy (SPEC 12.2). */
        'print:autoFlags': async ({ tablet, flags }: { tablet: TabletKey; flags: Record<string, boolean> }) => {
          await sql(
            `update tablet_profiles set auto_print_kitchen = $2, auto_reprint_kitchen_on_edit = $3, auto_print_bill = $4 where id = $1`,
            [SEED.tablets[tablet], flags.auto_print_kitchen ?? true, flags.auto_reprint_kitchen_on_edit ?? true, flags.auto_print_bill ?? true],
          );
          return null;
        },
        /** Đổi menu (và loại đơn mặc định nếu có) của quầy, như chủ sửa quầy ở Cài đặt. */
        'db:tabletMenu': async ({ tablet, menu, dine }: { tablet: TabletKey; menu: keyof typeof SEED.menus; dine?: 'dinein' | 'takeaway' }) => {
          await sql('update tablet_profiles set menu_id = $2, default_dine_type = coalesce($3, default_dine_type) where id = $1', [
            SEED.tablets[tablet],
            SEED.menus[menu],
            dine ?? null,
          ]);
          return null;
        },
        /** Lùi giờ tạo các lệnh đang chờ (giả lập 2 phút trôi qua mà không máy nào nhận). */
        'print:age': async (seconds: number) => {
          await sql(`update print_jobs set created_at = created_at - make_interval(secs => $1) where status = 'pending'`, [seconds]);
          return null;
        },
        'db:orders': (tablet: keyof typeof SEED.tablets) =>
          sql(
            `select o.id, o.device_seq, o.code, o.dine_type, o.status, o.total, o.label, o.table_no,
                    o.payment_method, o.cash_given, o.opened_shift_id, o.paid_shift_id, o.address, o.ship_fee, o.ship_mode, o.ship_payout,
                    o.served_at is not null as served, o.delete_reason,
                    coalesce((select json_agg(json_build_object('product_id', i.product_id, 'qty', i.qty,
                                'unit_price_snap', i.unit_price_snap, 'toppings', i.toppings_snap) order by i.sort)
                                from order_items i where i.order_id = o.id and i.removed_at is null), '[]') as items
               from orders o where o.tablet_profile_id = $1 order by o.device_seq`,
            [SEED.tablets[tablet]],
          ),
        /** Đóng ca đang mở của tablet bằng tablet giả lập phía server (khi máy thật đã bị xóa để giả lập điện thoại chủ). */
        'sim:closeShift': async ({ tablet, boxes, plates, cash }: { tablet: keyof typeof SEED.tablets; boxes: number; plates: number; cash: number }) => {
          const [s] = await sql<{ id: string }>("select id from shifts where tablet_profile_id = $1 and status = 'open'", [SEED.tablets[tablet]]);
          if (!s) throw new Error('không có ca đang mở');
          const sim = new TabletSim(await tabletClient(SEED.tablets[tablet]), SEED.tablets[tablet]);
          sim.shiftId = s.id;
          const r = await sim.closeShift(boxes, plates, cash);
          if (r.status !== 'ok') throw new Error(`đóng ca: ${JSON.stringify(r)}`);
          return s.id;
        },
        /** Ảnh món: `image_path` đang lưu + các file của món đó trong bucket product-images. */
        'db:productImage': async (productId: string) => {
          const [p] = await sql<{ image_path: string | null }>('select image_path from products where id = $1', [productId]);
          const files = await sql<{ name: string }>(
            "select name from storage.objects where bucket_id = 'product-images' and name like 'products/' || $1 || '/%' order by name",
            [productId],
          );
          return { image_path: p?.image_path ?? null, files: files.map((f) => f.name) };
        },
        /** Khách nợ trên server. */
        'db:customers': () => sql('select id, name, description, phone, created_by_shift_id from customers order by name, description'),
        /** Lùi giờ ghi nợ của đơn (chưa trả) `days` ngày, để thử lọc Sổ nợ theo ngày. */
        'db:backdate-paid': async ({ orderId, days }: { orderId: string; days: number }) => {
          await sql(`update orders set paid_at = paid_at - make_interval(days => $2) where id = $1`, [orderId, days]);
          return null;
        },
        /** Dư nợ theo khách gốc (cùng hàm server dùng cho Telegram / tablet). */
        'db:balance': async (customerId: string) => {
          const [r] = await sql<{ b: number }>('select private.customer_balance($1) as b', [customerId]);
          return r.b;
        },
        /** Chủ ghi khoản chi vào ca đang mở của quầy (RPC `owner_create_expense`, như từ chi tiết ca). */
        'owner:expense': async ({ tablet, amount, note }: { tablet: TabletKey; amount: number; note: string }) => {
          const [s] = await sql<{ id: string }>(`select id from shifts where tablet_profile_id = $1 and status = 'open'`, [SEED.tablets[tablet]]);
          const { error } = await (await ownerClient()).rpc('owner_create_expense', { p_shift: s.id, p_amount: amount, p_note: note });
          if (error) throw error;
          return null;
        },
        'db:expenses': () => sql('select amount, note, actor_kind, voided_at is not null as voided from shift_expenses order by at'),
        /** Đối soát ca (hàm SQL). */
        'db:reconcile': async (shiftId: string) => {
          const [r] = await sql<{ r: unknown }>('select private.reconcile_shift($1) as r', [shiftId]);
          return r.r;
        },
        /**
         * Nợ có sẵn: tablet B (giả lập phía server) mở ca, bán các đơn ghi nợ cho khách đã chỉ định rồi đóng ca.
         * Trả về id các đơn theo thứ tự.
         */
        'scenario:debts': async (sales: Array<{ customer: keyof typeof SEED.customers; product: keyof typeof SEED.products }>) => {
          const sim = new TabletSim(await tabletClient(SEED.tablets.B), SEED.tablets.B);
          if ((await sim.openShift('Mai')).status !== 'ok') throw new Error('mở ca B');
          const ids: string[] = [];
          for (const s of sales) {
            const o = await sim.createOrder([item(s.product)]);
            const r = await sim.pay(o.id, o.total, 'debt', { customer: debtCustomer(SEED.customers[s.customer], 'Dũng') });
            if (o.result.status !== 'ok' || r.status !== 'ok') throw new Error(`ghi nợ: ${JSON.stringify([o.result, r])}`);
            ids.push(o.id);
          }
          await sim.closeShift(150, 0, 300_000);
          return ids;
        },
        /**
         * H38: cron thật của Supabase local chạy mỗi phút ⇒ dời giờ tổng kết sang 23:59 để nó không tự gửi giữa test,
         * và bỏ tin tổng kết nó có thể đã gửi ngay sau khi reset.
         */
        'summary:prepare': async () => {
          await withPg(async (c) => {
            await c.query(`update settings set daily_summary_time = '23:59'`);
            await c.query('alter table notifications disable trigger forbid_delete');
            await c.query(`delete from notifications where kind = 'daily_summary'`);
            await c.query('alter table notifications enable trigger forbid_delete');
          });
          return null;
        },
        /** "Tua đồng hồ": gọi thẳng hàm cron với thời điểm hôm nay (giờ VN) lúc `hhmm`. Trả id thông báo hoặc null. */
        'cron:tick': async (hhmm: string) => {
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
          const [r] = await sql<{ id: string | null }>('select private.daily_summary_tick($1::timestamptz) as id', [`${today}T${hhmm}:00+07:00`]);
          return r.id;
        },
        /**
         * "Máy khác" cùng quầy báo hết / bán lại (sync_push `set_sold_out`) trong ca đang mở của quầy
         * (ca do máy thật trong trình duyệt mở). Trả kết quả của server.
         */
        'sim:soldOut': async (a: { tablet: TabletKey; kind: 'product' | 'topping'; item: string; soldOut: boolean }) => {
          const [s] = await sql<{ id: string }>("select id from shifts where tablet_profile_id = $1 and status = 'open'", [SEED.tablets[a.tablet]]);
          if (!s) throw new Error('không có ca đang mở');
          const c = await tabletClient(SEED.tablets[a.tablet]);
          const id = a.kind === 'product' ? SEED.products[a.item as ProductKey] : SEED.toppings[a.item as ToppingKey];
          const r = await push(c, wire('set_sold_out', id, { shift_id: s.id, item_kind: a.kind, item_id: id, sold_out: a.soldOut }, new Date().toISOString()));
          ok('báo hết món', r);
          return r;
        },
        /** Hết món hôm nay mà một quầy đọc được (RPC `sold_out_today`, đúng như tablet đọc): "quầy:loại:id". */
        'db:soldOutToday': async (tablet: TabletKey) => {
          const c = await tabletClient(SEED.tablets[tablet]);
          const { data, error } = await c.rpc('sold_out_today');
          if (error) throw error;
          return (data as Array<{ tablet_profile_id: string; item_kind: string; item_id: string }>)
            .map((r) => `${r.tablet_profile_id}:${r.item_kind}:${r.item_id}`)
            .sort();
        },
        /** Lùi một đơn về `days` ngày trước (giờ tạo + giờ thu), để thử lọc theo ngày. */
        'db:moveOrderDays': async ({ id, days }: { id: string; days: number }) => {
          await sql(
            `update orders set created_at = created_at - make_interval(days => $2),
                               paid_at = paid_at - make_interval(days => $2) where id = $1`,
            [id, days],
          );
          return null;
        },
        /** Hồ sơ tablet đang lưu trên server. */
        'db:profileMenu': async (tablet: keyof typeof SEED.tablets) => {
          const [r] = await sql<{ menu_id: string }>('select menu_id from tablet_profiles where id = $1', [SEED.tablets[tablet]]);
          return r.menu_id;
        },
        /** Bàn của quầy theo thứ tự: "tên" (đang dùng) hoặc "tên (ẩn)". */
        'db:tables': async (tablet: keyof typeof SEED.tablets) => {
          const rows = await sql<{ name: string; active: boolean }>('select name, active from tables where tablet_profile_id = $1 order by sort, name', [SEED.tablets[tablet]]);
          return rows.map((r) => (r.active ? r.name : `${r.name} (ẩn)`));
        },
      });
      return config;
    },
  },
});
