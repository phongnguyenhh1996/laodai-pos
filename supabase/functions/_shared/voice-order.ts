// Gọi món bằng giọng nói (docs/plans/goi-mon-giong-noi.md, ADR 0011): phần thuần của edge function `voice-order`.
// Menu của quầy ⇒ `prompt` cho STT, request Jev; `answers` của Jev ⇒ dòng giỏ + phần bị bỏ.
// Chuyển từ `sttPrompt` / `buildRequest` / `toOrder` của demo/voice-order/index.html (đã chạy ổn trên máy POS thật).
// Mọi câu hỏi, lựa chọn, ngưỡng nằm ở file này. Không import Deno / npm: chạy được cả trong vitest.

/** Số phần tối đa một món (`sl_k`). */
export const MAX_QTY = 10;
/** `goi_k` ≥ ngưỡng ⇒ khách gọi món đó. */
export const ITEM_YES = 0.5;
/** `goi_k` từ ngưỡng này đến dưới `ITEM_YES` ⇒ không rõ: bỏ dòng (tablet không đọc). Dưới ⇒ không gọi. */
export const ITEM_UNSURE = 0.3;
/** Topping lấy khi `noul` ≥ ngưỡng. */
export const TOPPING_NOUL_MIN = 0.5;
/** Chữ STT cắt còn ≤ bấy nhiêu ký tự trước khi gửi Jev. */
export const MAX_TEXT = 300;
/** Giới hạn số lựa chọn của câu hỏi `choice` (TypeSafe). */
export const MAX_CHOICES = 255;

export const JEV_MODEL = 'jev-latest';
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
  | { reason: 'unclear'; name: string }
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

/**
 * Prompt STT dài tối đa bấy nhiêu ký tự. Whisper chỉ nhận 224 token prompt và cắt bỏ phần đầu;
 * tiếng Việt có dấu ≈ 1,7 ký tự / token (đo bằng tokenizer whisper-large-v3).
 */
export const MAX_STT_PROMPT = 380;

/** Số lượng lần lượt gắn cho từng món trong câu mẫu (viết bằng chữ số: Whisper hay nghe "hai cơm" thành "hãy cơm"). */
const SAMPLE_QTY = [2, 1, 3, 1];
/** Số món trong một câu mẫu (ít câu thì ít chữ thừa, chứa được nhiều tên hơn). */
const SAMPLE_PER_SENTENCE = 4;

const lowerFirst = (s: string) => s.charAt(0).toLocaleLowerCase('vi') + s.slice(1);

/**
 * `prompt` cho STT: vài câu gọi món mẫu theo cách nhân viên nói thật ở quầy (log debug 2026-12-10), dùng đúng tên
 * món / combo / topping của quầy, giữ cả giá trong tên vì nhân viên đọc giá để chọn loại ("cơm gà xối mỡ 50k").
 * Ví dụ: "Bàn số 10, 2 cơm đùi chiên mắm, 1 cơm gà xé bóp, 3 cơm sườn non. 1 cơm trứng 25k, 2 … mang về. 1 đơn ship, …"
 * Whisper coi `prompt` là đoạn nói ngay trước nên bắt chước văn phong và chính tả của nó: nghe đúng tên riêng
 * ("đùi" thay "đuôi", "chiên mắm" thay "chiên mặn") và viết số lượng, số bàn bằng chữ số.
 * Tên chỉ khác giá chỉ lấy loại đầu. Quá `MAX_STT_PROMPT` ⇒ bỏ bớt tên ở cuối (thứ tự chủ đặt).
 */
export function sttPrompt(menu: VoiceMenu): string {
  const seen = new Set<string>();
  const names = [...menu.products, ...menu.combos, ...menu.toppings]
    .map((x) => lowerFirst(x.name.trim().replace(/\b(\d+)K\b/g, '$1k')))
    // Các loại chỉ khác giá ("cơm gà xối mỡ 50k" / "55k") chỉ cần một câu mẫu: chữ mới khó nghe, số thì không.
    .filter((n) => {
      const key = n.replace(/\s*\b\d+k\b/g, '').trim().toLowerCase();
      return key && !seen.has(key) && seen.add(key);
    });
  const tables = menu.tables;
  // Câu thứ k: mở bằng bàn / đuôi mang về / mở bằng đơn ship, như log thật.
  const sentence = (k: number, items: string) => {
    if (k % 3 === 0) return tables.length ? `Bàn số ${tables[Math.floor(k / 3) % tables.length]}, ${items}.` : `${items}.`;
    if (k % 3 === 1) return `${items} mang về.`;
    return `1 đơn ship, ${items}.`;
  };
  const build = (n: number) => {
    const parts = names.slice(0, n).map((name, i) => `${SAMPLE_QTY[i % SAMPLE_QTY.length]} ${name}`);
    const sentences: string[] = [];
    for (let i = 0; i < parts.length; i += SAMPLE_PER_SENTENCE) {
      const s = sentence(sentences.length, parts.slice(i, i + SAMPLE_PER_SENTENCE).join(', '));
      sentences.push(s.charAt(0).toLocaleUpperCase('vi') + s.slice(1));
    }
    return sentences.length ? sentences.join(' ') : `${tables.length ? `Bàn số ${tables[0]}. ` : ''}Mang về. 1 đơn ship.`;
  };
  let n = names.length;
  while (n > 0 && build(n).length > MAX_STT_PROMPT) n--;
  return build(n);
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

/** Món / combo có tên chứa tên `item` (vd "Cơm gà" ⇒ "Cơm gà đùi", "Cơm gà canh"): dễ nhầm, nên nêu trong tiêu chí. */
function similarNames(item: Item, all: readonly Item[]): string[] {
  const name = item.name.toLowerCase();
  return all.filter((x) => x !== item && x.name.toLowerCase().includes(name)).map((x) => x.name);
}

/**
 * Một request Jev cho cả câu. Hỏi theo **từng món / combo trong menu** (không hỏi "món thứ i", không bắt Jev đếm):
 * `goi_k` (noul: có gọi không), `sl_k` (số phần), `topping_k_t` (noul: thêm topping), cùng `loai_don`, `ban`.
 * Code đọc `sl_k` / `topping_k_t` chỉ khi `goi_k` là có.
 */
export function buildJevRequest(text: string, menu: VoiceMenu): JevRequest {
  const all = items(menu);
  const tables = menu.tables.map(tableLabel);
  if (tables.length + 1 > MAX_CHOICES) {
    throw new VoiceMenuTooLongError(`Bàn quá ${MAX_CHOICES - 1} lựa chọn`);
  }
  const productName = new Map(menu.products.map((p) => [p.id, p.name]));
  const toppingName = new Map(menu.toppings.map((t) => [t.id, t.name]));

  const questions: Record<string, JevQuestion> = {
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
  all.forEach((item, i) => {
    const k = i + 1;
    const similar = similarNames(item, all);
    questions[itemKey(k)] = {
      type: 'noul',
      instructions: `Khách gọi ${item.name} trong \`cau_khach_goi\`.`,
      criteria: {
        true: `Khách gọi ${item.name}, kể cả gọi bằng tên tắt hay tên lóng`,
        false: similar.length
          ? `Khách không gọi ${item.name}, hoặc chỉ gọi ${similar.join(' / ')}`
          : `Khách không nhắc tới ${item.name}`,
      },
    };
    questions[qtyKey(k)] = {
      type: 'choice',
      instructions: `Khách gọi bao nhiêu phần ${item.name} trong \`cau_khach_goi\`?`,
      criteria: choices(range(MAX_QTY)),
    };
    menu.toppings.forEach((t, j) => {
      questions[toppingKey(k, j)] = {
        type: 'noul',
        instructions: `Khách muốn thêm ${t.name} vào ${item.name} trong \`cau_khach_goi\`.`,
        criteria: { true: `Khách nói ${item.name} thêm ${t.name}`, false: `Khách không nhắc thêm ${t.name} cho ${item.name}` },
      };
    });
  });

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

// Khóa câu hỏi theo vị trí món / topping trong menu (id uuid có dấu "-", không đưa vào khóa).
const itemKey = (k: number) => `goi_${k}`;
const qtyKey = (k: number) => `sl_${k}`;
const toppingKey = (k: number, index: number) => `topping_${k}_${index + 1}`;

/** Một câu trả lời của Jev (chỉ các trường dùng tới). */
export interface JevAnswer {
  choice?: string;
  confidence?: number;
  noul?: number;
}
export type JevAnswers = Record<string, JevAnswer | undefined>;

/** `answers` của Jev ⇒ dòng giỏ + phần bị bỏ. Không ra món nào ⇒ `lines` rỗng (tablet không lưu). */
export function readJevAnswers(answers: JevAnswers, menu: VoiceMenu): VoiceUnderstanding {
  const soldProduct = new Set(menu.sold_out.product_ids);
  const soldTopping = new Set(menu.sold_out.topping_ids);
  const lines: VoiceLine[] = [];
  const dropped: VoiceDropped[] = [];

  items(menu).forEach((item, i) => {
    const k = i + 1;
    const yes = answers[itemKey(k)]?.noul ?? 0;
    if (yes < ITEM_UNSURE) return;
    if (yes < ITEM_YES) {
      dropped.push({ reason: 'unclear', name: item.name });
      return;
    }
    const soldOut = item.kind === 'product' ? soldProduct.has(item.id) : soldProduct.has(item.product_id) || item.topping_ids.some((t) => soldTopping.has(t));
    if (soldOut) {
      dropped.push({ reason: 'sold_out', name: item.name });
      return;
    }
    const included = new Set(item.kind === 'combo' ? item.topping_ids : []);
    const topping_ids: string[] = [];
    menu.toppings.forEach((t, j) => {
      if ((answers[toppingKey(k, j)]?.noul ?? 0) < TOPPING_NOUL_MIN) return;
      if (included.has(t.id)) return;
      if (soldTopping.has(t.id)) {
        dropped.push({ reason: 'sold_out', name: t.name });
        return;
      }
      topping_ids.push(t.id);
    });
    const qty = Number(answers[qtyKey(k)]?.choice);
    lines.push({ kind: item.kind, id: item.id, qty: Number.isInteger(qty) && qty >= 1 && qty <= MAX_QTY ? qty : 1, topping_ids });
  });

  const dine = answers.loai_don?.choice;
  const table = menu.tables.find((t) => tableLabel(t) === answers.ban?.choice) ?? null;
  const dine_type = dine && Object.prototype.hasOwnProperty.call(DINE_OPTIONS, dine) ? DINE_OPTIONS[dine].type : null;
  return { lines, dropped, dine_type, table };
}

/** Tóm tắt một lần nói để log debug: chữ nghe được, câu trả lời Jev đáng chú ý, kết quả. Không có thông tin nhân viên. */
export interface VoiceDebug {
  text: string;
  /** Dịch vụ đã chuyển giọng thành chữ (Gemini, hết lượt thì Groq). */
  stt?: 'gemini' | 'groq';
  /** Món / combo Jev cho xác suất "có gọi" ≥ 0,1: số phần, topping có xác suất ≥ 0,1. */
  jev?: Array<{ mon: string; goi: number; sl?: string; topping?: Record<string, number> }>;
  loai_don?: JevAnswer;
  ban?: JevAnswer;
  result?: VoiceUnderstanding;
  error?: string;
}

const round = (x: number) => Math.round(x * 100) / 100;

export function voiceDebug(text: string, answers: JevAnswers, menu: VoiceMenu, result: VoiceUnderstanding): VoiceDebug {
  const jev: NonNullable<VoiceDebug['jev']> = [];
  items(menu).forEach((item, i) => {
    const k = i + 1;
    const goi = answers[itemKey(k)]?.noul ?? 0;
    if (goi < 0.1) return;
    const topping: Record<string, number> = {};
    menu.toppings.forEach((t, j) => {
      const n = answers[toppingKey(k, j)]?.noul ?? 0;
      if (n >= 0.1) topping[t.name] = round(n);
    });
    jev.push({ mon: item.name, goi: round(goi), sl: answers[qtyKey(k)]?.choice, ...(Object.keys(topping).length ? { topping } : {}) });
  });
  const brief = (a: JevAnswer | undefined) => a && { choice: a.choice, confidence: a.confidence === undefined ? undefined : round(a.confidence) };
  return { text, jev, loai_don: brief(answers.loai_don), ban: brief(answers.ban), result };
}
