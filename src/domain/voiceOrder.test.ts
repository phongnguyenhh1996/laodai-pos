import { describe, expect, it } from 'vitest';
import { newDraft } from './cart';
import { soldOutAt, type SoldOut } from './catalog';
import { CHA, COMBOS, COMBO_XOI_FULL, COM_GA, PRODUCTS, TOPPINGS, TRUNG, XOI_GA, XOI_MENU, XOI_XEO } from './fixtures';
import type { TableChoice } from './tables';
import { VOICE_FAILED, voiceMenu, voiceOrderDraft, type VoiceMenuContext, type VoiceUnderstanding } from './voiceOrder';

const CHOICES: TableChoice[] = [
  { name: '1', state: 'serve' },
  { name: '2', state: 'empty' },
  { name: '3', state: 'empty' },
];

function ctx(over: Partial<VoiceMenuContext> & { sold?: SoldOut[] } = {}): VoiceMenuContext {
  let n = 0;
  const { sold = [], ...rest } = over;
  return {
    base: newDraft({ default_dine_type: 'takeaway' }),
    menuId: XOI_MENU,
    products: PRODUCTS,
    toppings: TOPPINGS,
    combos: COMBOS,
    choices: CHOICES,
    soldOut: soldOutAt(sold, 'tab-a', '2026-12-10'),
    newId: () => `l${++n}`,
    ...rest,
  };
}

const said = (r: Partial<VoiceUnderstanding>): VoiceUnderstanding => ({ lines: [], dropped: [], dine_type: null, table: null, ...r });
const soldOut = (item_kind: 'product' | 'topping', item_id: string): SoldOut => ({ tablet_profile_id: 'tab-a', day: '2026-12-10', item_kind, item_id, at: '' });

describe('voiceOrderDraft', () => {
  it('đủ món, topping, số lượng, Tại chỗ bàn khách nói ⇒ bản nháp lưu được + câu đọc to', () => {
    const r = voiceOrderDraft(
      said({
        lines: [
          { kind: 'product', id: XOI_GA.id, qty: 2, topping_ids: [TRUNG.id] },
          { kind: 'product', id: XOI_XEO.id, qty: 1, topping_ids: [] },
        ],
        dine_type: 'dinein',
        table: '3',
      }),
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.draft.dine_type).toBe('dinein');
    expect(r.draft.table_no).toBe('3');
    expect(r.draft.items.map((it) => [it.product_id, it.qty, it.toppings_snap.map((t) => t.id)])).toEqual([
      [XOI_GA.id, 2, [TRUNG.id]],
      [XOI_XEO.id, 1, []],
    ]);
    expect(r.speech).toBe('Đã lưu: 2 Xôi gà thêm Trứng, 1 Xôi xéo, bàn 3');
  });

  it('combo: dòng = món chính + topping của combo; topping thêm không trùng topping có sẵn', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'combo', id: COMBO_XOI_FULL.id, qty: 1, topping_ids: [TRUNG.id] }] }), ctx());
    expect(r.ok && r.draft.items[0].toppings_snap.map((t) => t.id)).toEqual([TRUNG.id, CHA.id]);
    expect(r.speech).toBe('Đã lưu: 1 Xôi gà full, mang về');
  });

  it('món không chắc (server bỏ) ⇒ lưu phần còn lại, không đọc tên món bị bỏ', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }], dropped: [{ reason: 'unclear', name: 'Xôi xéo' }] }), ctx());
    expect(r.ok).toBe(true);
    expect(r.speech).toBe('Đã lưu: 1 Xôi gà, mang về');
  });

  it('không ra được món nào ⇒ không lưu, đọc câu báo lỗi', () => {
    expect(voiceOrderDraft(said({}), ctx())).toEqual({ ok: false, speech: VOICE_FAILED });
    expect(voiceOrderDraft(said({ dropped: [{ reason: 'unclear', name: 'Xôi xéo' }] }), ctx())).toEqual({ ok: false, speech: VOICE_FAILED });
  });

  it('hết món: server bỏ, hoặc máy vừa báo hết (kiểm lại) ⇒ bỏ dòng; topping hết ⇒ chỉ bỏ topping', () => {
    const r = voiceOrderDraft(
      said({
        lines: [
          { kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [TRUNG.id, CHA.id] },
          { kind: 'product', id: XOI_XEO.id, qty: 1, topping_ids: [] },
        ],
        dropped: [{ reason: 'sold_out', name: 'Xôi pate' }],
      }),
      ctx({ sold: [soldOut('product', XOI_XEO.id), soldOut('topping', CHA.id)] }),
    );
    expect(r.ok && r.draft.items.map((it) => [it.product_id, it.toppings_snap.map((t) => t.id)])).toEqual([[XOI_GA.id, [TRUNG.id]]]);
    expect(r.speech).toBe('Đã lưu: 1 Xôi gà thêm Trứng, mang về. Đã hết món Xôi pate. Đã hết món Chả. Đã hết món Xôi xéo');
  });

  it('combo có topping đang hết ⇒ bỏ cả combo', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'combo', id: COMBO_XOI_FULL.id, qty: 1, topping_ids: [] }] }), ctx({ sold: [soldOut('topping', TRUNG.id)] }));
    expect(r).toEqual({ ok: false, speech: `${VOICE_FAILED}. Đã hết món Xôi gà full` });
  });

  it('món ngừng bán / khác menu của quầy ⇒ bỏ lặng lẽ', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: COM_GA.id, qty: 1, topping_ids: [] }] }), ctx());
    expect(r).toEqual({ ok: false, speech: VOICE_FAILED });
  });

  it('không nói loại đơn ⇒ loại đơn mặc định của quầy (không có bàn khi Mang về)', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }] }), ctx());
    expect(r.ok && [r.draft.dine_type, r.draft.table_no]).toEqual(['takeaway', null]);
  });

  it('nói bàn mà không nói loại đơn ⇒ Tại chỗ ở bàn đó', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }], table: '2' }), ctx());
    expect(r.ok && [r.draft.dine_type, r.draft.table_no]).toEqual(['dinein', '2']);
  });

  it('Tại chỗ, không nói bàn ⇒ bàn trống đầu tiên; hết bàn trống ⇒ bàn đầu tiên', () => {
    const line = { kind: 'product' as const, id: XOI_GA.id, qty: 1, topping_ids: [] };
    const free = voiceOrderDraft(said({ lines: [line], dine_type: 'dinein' }), ctx());
    expect(free.ok && free.draft.table_no).toBe('2');
    const full = voiceOrderDraft(said({ lines: [line], dine_type: 'dinein' }), ctx({ choices: CHOICES.map((c) => ({ ...c, state: 'pay' })) }));
    expect(full.ok && full.draft.table_no).toBe('1');
    expect(full.speech).toBe('Đã lưu: 1 Xôi gà, bàn 1');
  });

  it('quầy mặc định Tại chỗ: giữ bàn bản nháp đang có (đơn mới từ ô bàn)', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }] }), ctx({ base: newDraft({ default_dine_type: 'takeaway' }, null, '3') }));
    expect(r.ok && [r.draft.dine_type, r.draft.table_no]).toEqual(['dinein', '3']);
  });

  it('nói bàn đang có khách ⇒ vẫn gán bàn đó; bàn không có ⇒ tự gán', () => {
    const line = { kind: 'product' as const, id: XOI_GA.id, qty: 1, topping_ids: [] };
    const busy = voiceOrderDraft(said({ lines: [line], dine_type: 'dinein', table: '1' }), ctx());
    expect(busy.ok && busy.draft.table_no).toBe('1');
    const none = voiceOrderDraft(said({ lines: [line], dine_type: 'dinein', table: '9' }), ctx());
    expect(none.ok && none.draft.table_no).toBe('2');
  });

  it('quầy chưa có bàn nào ⇒ Tại chỗ không bàn', () => {
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }], dine_type: 'dinein' }), ctx({ choices: [] }));
    expect(r.ok && r.draft.table_no).toBeNull();
    expect(r.speech).toBe('Đã lưu: 1 Xôi gà');
  });

  it('Ship ⇒ đọc "ship"; rời ship về loại khác ⇒ bỏ phí ship', () => {
    const line = { kind: 'product' as const, id: XOI_GA.id, qty: 1, topping_ids: [] };
    const ship = voiceOrderDraft(said({ lines: [line], dine_type: 'delivery' }), ctx({ base: newDraft({ default_dine_type: 'takeaway' }, { ship_mode: 'shop', ship_fee: 10_000, ship_payout: 0 }) }));
    expect(ship.ok && [ship.draft.dine_type, ship.draft.ship_fee]).toEqual(['delivery', 10_000]);
    expect(ship.speech).toBe('Đã lưu: 1 Xôi gà, ship');
  });

  it('đơn mới đã có món bấm tay ⇒ giữ, thêm dòng giọng nói; giọng nói không ra món ⇒ không lưu', () => {
    const base = { ...newDraft({ default_dine_type: 'takeaway' }), items: [{ id: 'x', product_id: XOI_XEO.id, name_snap: 'Xôi xéo', unit_price_snap: 15_000, qty: 1, toppings_snap: [] }] };
    const r = voiceOrderDraft(said({ lines: [{ kind: 'product', id: XOI_GA.id, qty: 1, topping_ids: [] }] }), ctx({ base }));
    expect(r.ok && r.draft.items.map((it) => it.product_id)).toEqual([XOI_XEO.id, XOI_GA.id]);
    expect(voiceOrderDraft(said({}), ctx({ base })).ok).toBe(false);
  });

  it('hai dòng giống hệt ⇒ gộp số lượng', () => {
    const line = { kind: 'product' as const, id: XOI_GA.id, qty: 1, topping_ids: [] };
    const r = voiceOrderDraft(said({ lines: [line, { ...line, qty: 2 }] }), ctx());
    expect(r.ok && r.draft.items.map((it) => it.qty)).toEqual([3]);
  });
});

describe('voiceMenu', () => {
  it('chỉ thứ đang bán của menu quầy, theo thứ tự chủ đặt; bàn đang dùng; món / topping hết hôm nay', () => {
    const m = voiceMenu(ctx({ sold: [soldOut('product', XOI_XEO.id), soldOut('topping', CHA.id)] }));
    expect(m.products.map((p) => p.name)).toEqual(['Xôi gà', 'Xôi xéo']);
    expect(m.toppings.map((t) => t.name)).toEqual(['Trứng', 'Chả']);
    expect(m.combos.map((c) => c.id)).toEqual(COMBOS.filter((c) => c.active && c.menu_id === XOI_MENU).map((c) => c.id));
    expect(m.tables).toEqual(['1', '2', '3']);
    expect(m.sold_out).toEqual({ product_ids: [XOI_XEO.id], topping_ids: [CHA.id] });
  });
});
