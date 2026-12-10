// Gọi món bằng giọng nói (docs/plans/goi-mon-giong-noi.md, ADR 0011): phần thuần của edge function `voice-order`.
// Menu của quầy ⇒ `prompt` cho STT, request Jev; `answers` của Jev ⇒ dòng giỏ + phần bị bỏ.
// Chuyển từ `sttPrompt` / `buildRequest` / `toOrder` của demo/voice-order/index.html (đã chạy ổn trên máy POS thật).
// Mọi câu hỏi, lựa chọn, ngưỡng nằm ở file này. Không import Deno / npm: chạy được cả trong vitest.

/** Một câu tối đa bấy nhiêu món (ô `mon_i`). */
export const MAX_SLOTS = 6;
/** Số phần tối đa một món (`sl_i`). */
export const MAX_QTY = 10;
/** Món có confidence dưới ngưỡng ⇒ bỏ dòng, báo "Không rõ món thứ N". */
export const ITEM_CONFIDENCE_MIN = 0.6;
/** Topping lấy khi `noul` ≥ ngưỡng. */
export const TOPPING_NOUL_MIN = 0.5;
/** Chữ STT cắt còn ≤ bấy nhiêu ký tự trước khi gửi Jev. */
export const MAX_TEXT = 300;
/** Giới hạn số lựa chọn của câu hỏi `choice` (TypeSafe). */
export const MAX_CHOICES = 255;

export const JEV_MODEL = 'jev-latest';
export const NONE = 'không có';
export const UNSAID = 'không nói';

export type VoiceDineType = 'dinein' | 'takeaway' | 'delivery';

const DINE_OPTIONS: Record<string, { type: VoiceDineType; criteria: string }> = {
  'Tại chỗ': { type: 'dinein', criteria: 'Khách ngồi ăn tại quán' },
  'Mang về': { type: 'takeaway', criteria: 'Khách mang đồ ăn đi' },
  Ship: { type: 'delivery', criteria: 'Quán giao hàng đến chỗ khách' },
};

/** Menu của quầy, server đọc theo phiên tablet (không tin dữ liệu tablet gửi lên). Chỉ thứ đang bán (`active`). */
export interface VoiceMenu {
  products: Array<{ id: string; name: string }>;
  toppings: Array<{ id: string; name: string }>;
  combos: Array<{ id: string; name: string; product_id: string; topping_ids: string[] }>;
  /** Tên bàn đang dùng của quầy, theo thứ tự chủ đặt. */
  tables: string[];
  /** Món / topping báo hết hôm nay ở quầy. */
  sold_out: { product_ids: string[]; topping_ids: string[] };
}

export interface VoiceLine {
  kind: 'product' | 'combo';
  id: string;
  qty: number;
  /** Topping thêm (không gồm topping đã có sẵn trong combo). */
  topping_ids: string[];
}

export type VoiceDropped =
  | { reason: 'unclear'; slot: number }
  | { reason: 'sold_out'; name: string };

/** Kết quả hiểu câu. Loại đơn / bàn null = khách không nói (giỏ tự áp mặc định của quầy, ticket 5). */
export interface VoiceUnderstanding {
  lines: VoiceLine[];
  dropped: VoiceDropped[];
  dine_type: VoiceDineType | null;
  table: string | null;
}

export class VoiceMenuTooLongError extends Error {}

type Item = { kind: 'product'; id: string; name: string } | { kind: 'combo'; id: string; name: string; product_id: string; topping_ids: string[] };

/** Món + combo có thể gọi, tên không trùng (trùng tên thì giữ cái đầu: Jev chỉ thấy tên). */
function items(menu: VoiceMenu): Item[] {
  const seen = new Set<string>();
  const all: Item[] = [
    ...menu.products.map((p) => ({ kind: 'product' as const, ...p })),
    ...menu.combos.map((c) => ({ kind: 'combo' as const, ...c })),
  ];
  return all.filter((x) => !seen.has(x.name) && seen.add(x.name));
}

/** Cắt chữ STT trước khi gửi Jev. */
export function clipText(text: string): string {
  return text.trim().slice(0, MAX_TEXT).trim();
}

/** Gợi ý từ vựng cho STT: tên món / combo / topping của quầy để nghe đúng tên riêng. */
export function sttPrompt(menu: VoiceMenu): string {
  const names = [...menu.products, ...menu.combos, ...menu.toppings].map((x) => x.name);
  return `Khách gọi món ở quán: ${names.join(', ')}. Tại chỗ, mang về, ship, bàn 5.`;
}

export interface JevQuestion {
  type: 'choice' | 'noul';
  instructions: string;
  criteria: Record<string, string | null>;
}

export interface JevRequest {
  model: string;
  state: {
    cau_khach_goi: string;
    thuc_don: { mon: string[]; combo: Array<{ ten: string; gom: string[] }>; topping: string[] };
    ban: string[];
  };
  questions: Record<string, JevQuestion>;
}

const choices = (arr: readonly string[]) => Object.fromEntries(arr.map((x) => [x, null]));
const range = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const tableLabel = (name: string) => `Bàn ${name}`;

/** Một request Jev cho cả câu: số món, từng ô món / số lượng / topping, loại đơn, bàn. */
export function buildJevRequest(text: string, menu: VoiceMenu): JevRequest {
  const itemNames = items(menu).map((x) => x.name);
  const tables = menu.tables.map(tableLabel);
  if (itemNames.length + 1 > MAX_CHOICES || tables.length + 1 > MAX_CHOICES) {
    throw new VoiceMenuTooLongError(`Menu / bàn quá ${MAX_CHOICES - 1} lựa chọn`);
  }
  const productName = new Map(menu.products.map((p) => [p.id, p.name]));
  const toppingName = new Map(menu.toppings.map((t) => [t.id, t.name]));

  const questions: Record<string, JevQuestion> = {
    so_mon: { type: 'choice', instructions: 'Trong `cau_khach_goi`, khách gọi bao nhiêu món khác nhau?', criteria: choices(range(MAX_SLOTS)) },
    loai_don: {
      type: 'choice',
      instructions: 'Khách muốn ăn ở đâu theo `cau_khach_goi`?',
      criteria: {
        ...Object.fromEntries(Object.entries(DINE_OPTIONS).map(([label, o]) => [label, o.criteria])),
        [UNSAID]: 'Câu nói không nhắc ăn tại chỗ, mang về hay ship',
      },
    },
    ban: {
      type: 'choice',
      instructions: 'Khách nói ngồi bàn số mấy trong `cau_khach_goi`?',
      criteria: { ...choices(tables), [UNSAID]: 'Câu nói không nhắc số bàn' },
    },
  };
  for (let i = 1; i <= MAX_SLOTS; i++) {
    questions[`mon_${i}`] = {
      type: 'choice',
      instructions: `Món thứ ${i} khách gọi trong \`cau_khach_goi\` là món nào trong \`thuc_don\`?`,
      criteria: { ...choices(itemNames), [NONE]: `Khách gọi ít hơn ${i} món` },
    };
    questions[`sl_${i}`] = {
      type: 'choice',
      instructions: `Khách gọi món thứ ${i} trong \`cau_khach_goi\` bao nhiêu phần?`,
      criteria: choices(range(MAX_QTY)),
    };
    menu.toppings.forEach((t, k) => {
      questions[toppingKey(i, k)] = {
        type: 'noul',
        instructions: `Khách muốn thêm ${t.name} vào món thứ ${i} trong \`cau_khach_goi\`.`,
        criteria: { true: `Khách nói món thứ ${i} thêm ${t.name}`, false: `Khách không nhắc ${t.name} cho món thứ ${i}` },
      };
    });
  }

  return {
    model: JEV_MODEL,
    state: {
      cau_khach_goi: text,
      thuc_don: {
        mon: menu.products.map((p) => p.name),
        combo: menu.combos.map((c) => ({
          ten: c.name,
          gom: [productName.get(c.product_id), ...c.topping_ids.map((id) => toppingName.get(id))].filter((x): x is string => !!x),
        })),
        topping: menu.toppings.map((t) => t.name),
      },
      ban: tables,
    },
    questions,
  };
}

// Khóa câu hỏi topping theo vị trí trong menu (id uuid có dấu "-", không đưa vào khóa).
const toppingKey = (slot: number, index: number) => `topping_${slot}_${index + 1}`;

/** Một câu trả lời của Jev (chỉ các trường dùng tới). */
export interface JevAnswer {
  choice?: string;
  confidence?: number;
  noul?: number;
}
export type JevAnswers = Record<string, JevAnswer | undefined>;

/** `answers` của Jev ⇒ dòng giỏ + phần bị bỏ. Không ra món nào ⇒ `lines` rỗng (tablet không lưu). */
export function readJevAnswers(answers: JevAnswers, menu: VoiceMenu): VoiceUnderstanding {
  const byName = new Map(items(menu).map((x) => [x.name, x]));
  const soldProduct = new Set(menu.sold_out.product_ids);
  const soldTopping = new Set(menu.sold_out.topping_ids);
  const lines: VoiceLine[] = [];
  const dropped: VoiceDropped[] = [];

  const count = Math.min(Number(answers.so_mon?.choice) || 0, MAX_SLOTS);
  for (let i = 1; i <= count; i++) {
    const mon = answers[`mon_${i}`];
    if (!mon?.choice || mon.choice === NONE) continue;
    if ((mon.confidence ?? 0) < ITEM_CONFIDENCE_MIN) {
      dropped.push({ reason: 'unclear', slot: i });
      continue;
    }
    const item = byName.get(mon.choice);
    if (!item) continue;
    const soldOut = item.kind === 'product' ? soldProduct.has(item.id) : soldProduct.has(item.product_id) || item.topping_ids.some((t) => soldTopping.has(t));
    if (soldOut) {
      dropped.push({ reason: 'sold_out', name: item.name });
      continue;
    }
    const included = new Set(item.kind === 'combo' ? item.topping_ids : []);
    const topping_ids: string[] = [];
    menu.toppings.forEach((t, k) => {
      if ((answers[toppingKey(i, k)]?.noul ?? 0) < TOPPING_NOUL_MIN) return;
      if (included.has(t.id)) return;
      if (soldTopping.has(t.id)) {
        dropped.push({ reason: 'sold_out', name: t.name });
        return;
      }
      topping_ids.push(t.id);
    });
    const qty = Number(answers[`sl_${i}`]?.choice);
    lines.push({ kind: item.kind, id: item.id, qty: Number.isInteger(qty) && qty >= 1 && qty <= MAX_QTY ? qty : 1, topping_ids });
  }

  const dine = answers.loai_don?.choice;
  const table = menu.tables.find((t) => tableLabel(t) === answers.ban?.choice) ?? null;
  const dine_type = dine && Object.prototype.hasOwnProperty.call(DINE_OPTIONS, dine) ? DINE_OPTIONS[dine].type : null;
  return { lines, dropped, dine_type, table };
}
