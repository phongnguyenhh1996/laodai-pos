// Gọi món bằng giọng nói (SPEC 4.12, ADR 0011, docs/plans/goi-mon-giong-noi.md ticket 5): phần thuần phía tablet.
// Kết quả edge function `voice-order` + danh mục trên máy ⇒ bản nháp giỏ để lưu ngay + câu đọc to.
// Server đã bỏ dòng không chắc / hết món; ở đây kiểm lại với danh mục trên máy (hết món vừa báo, món vừa ngừng bán).
import { addLine, setDineType, type CartDraft } from './cart';
import { sortCatalog, type SoldOutSet } from './catalog';
import { buildItem } from './pricing';
import { firstFreeTable, type TableChoice } from './tables';
import type { Combo, DineType, OrderItem, Product, Topping } from './types';
import type { VoiceDropped, VoiceMenu, VoiceUnderstanding } from '../../supabase/functions/_shared/voice-order';

export type { VoiceDropped, VoiceLine, VoiceMenu, VoiceUnderstanding } from '../../supabase/functions/_shared/voice-order';

/** Trả về từ `voice-order` khi thành công. `text` (chữ nghe được) chỉ để hiện, không lưu. */
export interface VoiceOrderResult extends VoiceUnderstanding {
  text: string;
}

/** Thả nút ⇒ tablet chờ cả lượt (tải file + STT 10 giây + Jev 6 giây) tối đa bấy nhiêu. */
export const VOICE_TIMEOUT_MS = 18_000;

/** Không lưu được gì (lỗi, quá giờ, chữ rỗng, không ra món nào). */
export const VOICE_FAILED = 'Không nhận dạng được giọng nói, vui lòng thử lại sau';
/** Giữ nút dưới 0,4 giây: giỏ báo, không gửi, không đọc to. */
export const VOICE_TOO_SHORT = 'Giữ nút lâu hơn khi nói';

export interface VoiceMenuContext {
  /** Bản nháp đơn mới của giỏ (loại đơn mặc định của quầy, ship theo ca, bàn đã tự gán). */
  base: CartDraft;
  menuId: string;
  products: readonly Product[];
  toppings: readonly Topping[];
  combos: readonly Combo[];
  /** Bảng chọn bàn hiện tại (bàn đang dùng + trạng thái). */
  choices: readonly TableChoice[];
  soldOut: SoldOutSet;
  newId: () => string;
}

/** Giỏ chưa có danh mục: TinyASR không có tên món để ưu tiên. */
export const EMPTY_VOICE_MENU: VoiceMenu = { products: [], toppings: [], combos: [], tables: [], sold_out: { product_ids: [], topping_ids: [] } };

/**
 * Menu của quầy trên máy ⇒ `VoiceMenu` để dựng `set_context` cho TinyASR (cùng `sttPrompt` với server, ADR 0013).
 * Lọc như `voice-order` đọc ở server: thứ đang bán của menu quầy, theo thứ tự chủ đặt; bàn đang dùng.
 */
export function voiceMenu(ctx: Pick<VoiceMenuContext, 'menuId' | 'products' | 'toppings' | 'combos' | 'choices' | 'soldOut'>): VoiceMenu {
  const mine = <T extends { active: boolean; menu_id: string; sort: number; name: string }>(rows: readonly T[]) =>
    sortCatalog(rows.filter((r) => r.active && r.menu_id === ctx.menuId));
  const products = mine(ctx.products);
  const toppings = mine(ctx.toppings);
  return {
    products: products.map((p) => ({ id: p.id, name: p.name })),
    toppings: toppings.map((t) => ({ id: t.id, name: t.name })),
    combos: mine(ctx.combos).map((c) => ({ id: c.id, name: c.name, product_id: c.product_id, topping_ids: [...c.topping_ids] })),
    tables: ctx.choices.map((c) => c.name),
    sold_out: {
      product_ids: products.filter((p) => ctx.soldOut.product(p.id)).map((p) => p.id),
      topping_ids: toppings.filter((t) => ctx.soldOut.topping(t.id)).map((t) => t.id),
    },
  };
}

export type VoiceOutcome = { ok: true; draft: CartDraft; speech: string } | { ok: false; speech: string };

const DINE_SPEECH: Record<DineType, string> = { dinein: '', takeaway: 'mang về', delivery: 'ship' };

/**
 * Kết quả hiểu câu ⇒ bản nháp để lưu ngay. Không ra dòng nào ⇒ không lưu (đọc to câu báo lỗi, kèm phần bị bỏ).
 * - Loại đơn: khách không nói ⇒ của bản nháp (mặc định quầy); nói bàn mà không nói loại đơn ⇒ Tại chỗ.
 * - Bàn (đơn Tại chỗ): bàn khách nói (kể cả đang có khách) ⇒ bàn bản nháp đang có ⇒ bàn trống đầu tiên ⇒ bàn đầu tiên.
 */
export function voiceOrderDraft(result: VoiceUnderstanding, ctx: VoiceMenuContext): VoiceOutcome {
  const dropped: VoiceDropped[] = [...result.dropped];
  const product = new Map(ctx.products.filter((p) => p.active && p.menu_id === ctx.menuId).map((p) => [p.id, p]));
  const topping = new Map(ctx.toppings.filter((t) => t.active && t.menu_id === ctx.menuId).map((t) => [t.id, t]));
  const combo = new Map(ctx.combos.filter((c) => c.active && c.menu_id === ctx.menuId).map((c) => [c.id, c]));

  // Món đã bấm tay trong đơn mới vẫn giữ; dòng giọng nói thêm vào sau.
  let items: OrderItem[] = [...ctx.base.items];
  const said: string[] = [];
  for (const line of result.lines) {
    const c = line.kind === 'combo' ? combo.get(line.id) : undefined;
    const p = product.get(c ? c.product_id : line.id);
    const base = c ? c.topping_ids.map((id) => topping.get(id)) : [];
    // Món / combo không còn trên máy (vừa ngừng bán, khác menu): bỏ lặng lẽ.
    if (!p || (line.kind === 'combo' && !c) || base.some((t) => !t)) continue;
    const name = c?.name ?? p.name;
    if (c ? ctx.soldOut.combo(c) : ctx.soldOut.product(p.id)) {
      dropped.push({ reason: 'sold_out', name });
      continue;
    }
    const extra: Topping[] = [];
    for (const id of line.topping_ids) {
      const t = topping.get(id);
      if (!t || c?.topping_ids.includes(id)) continue;
      if (ctx.soldOut.topping(id)) dropped.push({ reason: 'sold_out', name: t.name });
      else extra.push(t);
    }
    items = addLine(items, buildItem(ctx.newId(), p, [...(base as Topping[]), ...extra], line.qty));
    said.push(`${line.qty} ${name}${extra.length ? ` thêm ${extra.map((t) => t.name).join(', ')}` : ''}`);
  }

  const notes = droppedSpeech(dropped);
  if (said.length === 0) return { ok: false, speech: sentence([VOICE_FAILED, ...notes]) };

  const dine: DineType = result.dine_type ?? (result.table ? 'dinein' : ctx.base.dine_type);
  let draft = setDineType({ ...ctx.base, items }, dine);
  if (dine === 'dinein') draft = { ...draft, table_no: pickTable(result.table, ctx) };
  const where = dine === 'dinein' ? (draft.table_no ? `bàn ${draft.table_no}` : '') : DINE_SPEECH[dine];
  const saved = `Đã lưu: ${[...said, where].filter(Boolean).join(', ')}`;
  return { ok: true, draft, speech: sentence([saved, ...notes]) };
}

function pickTable(said: string | null, ctx: VoiceMenuContext): string | null {
  if (said && ctx.choices.some((c) => c.name === said)) return said;
  const current = ctx.base.dine_type === 'dinein' ? ctx.base.table_no?.trim() : null;
  if (current) return current;
  return firstFreeTable(ctx.choices) ?? ctx.choices[0]?.name ?? null;
}

/** "Đã hết món Trứng" (mỗi tên một lần). Món không chắc thì bỏ lặng lẽ, không đọc. */
function droppedSpeech(dropped: readonly VoiceDropped[]): string[] {
  const out = dropped.filter((d) => d.reason === 'sold_out').map((d) => `Đã hết món ${d.name}`);
  return [...new Set(out)];
}

const sentence = (parts: readonly string[]) => parts.join('. ');
