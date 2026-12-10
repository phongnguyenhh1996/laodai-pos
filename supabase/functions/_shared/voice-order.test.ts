import { describe, expect, it } from 'vitest';
import {
  MAX_CHOICES,
  MAX_SLOTS,
  NONE,
  UNSAID,
  VoiceMenuTooLongError,
  buildJevRequest,
  clipText,
  readJevAnswers,
  sttPrompt,
  type JevAnswers,
  type VoiceMenu,
} from './voice-order';

// Menu cơm gà (giống seed): 2 món, 3 topping, 1 combo gồm Cơm gà + Canh.
const menu: VoiceMenu = {
  products: [
    { id: 'p-com', name: 'Cơm gà' },
    { id: 'p-dui', name: 'Cơm gà đùi' },
  ],
  toppings: [
    { id: 't-canh', name: 'Canh' },
    { id: 't-trung', name: 'Trứng' },
    { id: 't-dua', name: 'Dưa góp' },
  ],
  combos: [{ id: 'c-canh', name: 'Cơm gà canh', product_id: 'p-com', topping_ids: ['t-canh'] }],
  tables: ['1', '2', '5'],
  sold_out: { product_ids: [], topping_ids: [] },
};

const sure = (choice: string) => ({ choice, confidence: 0.95 });

describe('sttPrompt', () => {
  it('liệt kê tên món, combo, topping của quầy', () => {
    expect(sttPrompt(menu)).toBe(
      'Khách gọi món ở quán: Cơm gà, Cơm gà đùi, Cơm gà canh, Canh, Trứng, Dưa góp. Tại chỗ, mang về, ship, bàn 5.',
    );
  });
});

describe('clipText', () => {
  it('bỏ khoảng trắng và cắt còn 300 ký tự', () => {
    expect(clipText('  hai cơm gà  ')).toBe('hai cơm gà');
    expect(clipText('a'.repeat(400))).toHaveLength(300);
    expect(clipText('   ')).toBe('');
  });
});

describe('buildJevRequest', () => {
  const req = buildJevRequest('2 cơm gà thêm trứng, bàn 5', menu);

  it('state có câu nói, thực đơn (combo kèm thành phần) và nhãn bàn', () => {
    expect(req.model).toBe('jev-latest');
    expect(req.state).toEqual({
      cau_khach_goi: '2 cơm gà thêm trứng, bàn 5',
      thuc_don: {
        mon: ['Cơm gà', 'Cơm gà đùi'],
        combo: [{ ten: 'Cơm gà canh', gom: ['Cơm gà', 'Canh'] }],
        topping: ['Canh', 'Trứng', 'Dưa góp'],
      },
      ban: ['Bàn 1', 'Bàn 2', 'Bàn 5'],
    });
  });

  it('mỗi ô món chọn trong món + combo hoặc "không có"; số lượng 1–10; một noul cho mỗi topping', () => {
    const keys = Object.keys(req.questions);
    expect(keys.filter((k) => k.startsWith('mon_'))).toHaveLength(MAX_SLOTS);
    expect(Object.keys(req.questions.mon_3.criteria)).toEqual(['Cơm gà', 'Cơm gà đùi', 'Cơm gà canh', NONE]);
    expect(req.questions.mon_3.criteria[NONE]).toBe('Khách gọi ít hơn 3 món');
    expect(Object.keys(req.questions.sl_1.criteria)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(Object.keys(req.questions.so_mon.criteria)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(keys.filter((k) => k.startsWith('topping_'))).toHaveLength(MAX_SLOTS * 3);
    expect(req.questions.topping_2_2).toMatchObject({ type: 'noul', instructions: 'Khách muốn thêm Trứng vào món thứ 2 trong `cau_khach_goi`.' });
  });

  it('loại đơn và bàn có lựa chọn "không nói"; câu hỏi nhắc trường state trong dấu `', () => {
    expect(Object.keys(req.questions.loai_don.criteria)).toEqual(['Tại chỗ', 'Mang về', 'Ship', UNSAID]);
    expect(Object.keys(req.questions.ban.criteria)).toEqual(['Bàn 1', 'Bàn 2', 'Bàn 5', UNSAID]);
    for (const q of Object.values(req.questions)) expect(q.instructions).toContain('`cau_khach_goi`');
  });

  it('tên trùng giữa món và combo chỉ xuất hiện một lần', () => {
    const dup = { ...menu, combos: [...menu.combos, { id: 'c-x', name: 'Cơm gà', product_id: 'p-com', topping_ids: [] }] };
    expect(Object.keys(buildJevRequest('x', dup).questions.mon_1.criteria)).toEqual(['Cơm gà', 'Cơm gà đùi', 'Cơm gà canh', NONE]);
  });

  it('quá 255 lựa chọn ⇒ lỗi cấu hình', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Món ${i}` }));
    expect(() => buildJevRequest('x', { ...menu, products: many(MAX_CHOICES - 1), combos: [] })).not.toThrow();
    expect(() => buildJevRequest('x', { ...menu, products: many(MAX_CHOICES), combos: [] })).toThrow(VoiceMenuTooLongError);
    const tables = Array.from({ length: MAX_CHOICES }, (_, i) => String(i + 1));
    expect(() => buildJevRequest('x', { ...menu, tables })).toThrow(VoiceMenuTooLongError);
  });
});

describe('readJevAnswers', () => {
  it('đọc món, số lượng, topping, loại đơn, bàn', () => {
    const a: JevAnswers = {
      so_mon: sure('2'),
      mon_1: sure('Cơm gà'),
      sl_1: sure('2'),
      topping_1_2: { noul: 0.9 },
      topping_1_3: { noul: 0.5 },
      mon_2: sure('Cơm gà đùi'),
      sl_2: sure('1'),
      topping_2_2: { noul: 0.49 },
      loai_don: sure('Tại chỗ'),
      ban: sure('Bàn 5'),
    };
    expect(readJevAnswers(a, menu)).toEqual({
      lines: [
        { kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung', 't-dua'] },
        { kind: 'product', id: 'p-dui', qty: 1, topping_ids: [] },
      ],
      dropped: [],
      dine_type: 'dinein',
      table: '5',
    });
  });

  it('ô lớn hơn so_mon hoặc "không có" bị bỏ qua, không báo', () => {
    const a: JevAnswers = { so_mon: sure('2'), mon_1: sure(NONE), mon_2: sure('Cơm gà'), mon_3: sure('Cơm gà đùi') };
    const r = readJevAnswers(a, menu);
    expect(r.lines.map((l) => l.id)).toEqual(['p-com']);
    expect(r.dropped).toEqual([]);
  });

  it('món confidence < 0,6 ⇒ bỏ dòng, báo ô không rõ, giữ các dòng khác', () => {
    const a: JevAnswers = { so_mon: sure('2'), mon_1: { choice: 'Cơm gà', confidence: 0.59 }, mon_2: { choice: 'Cơm gà đùi', confidence: 0.6 } };
    const r = readJevAnswers(a, menu);
    expect(r.lines.map((l) => l.id)).toEqual(['p-dui']);
    expect(r.dropped).toEqual([{ reason: 'unclear', slot: 1 }]);
  });

  it('combo: lấy đúng combo, topping có sẵn trong combo không thêm lần nữa', () => {
    const a: JevAnswers = { so_mon: sure('1'), mon_1: sure('Cơm gà canh'), sl_1: sure('3'), topping_1_1: { noul: 0.99 }, topping_1_2: { noul: 0.8 } };
    expect(readJevAnswers(a, menu).lines).toEqual([{ kind: 'combo', id: 'c-canh', qty: 3, topping_ids: ['t-trung'] }]);
  });

  it('món hết ⇒ bỏ dòng; combo có món chính / topping hết ⇒ bỏ combo; topping hết ⇒ chỉ bỏ topping', () => {
    const out = { ...menu, sold_out: { product_ids: ['p-dui'], topping_ids: ['t-trung'] } };
    const a: JevAnswers = { so_mon: sure('2'), mon_1: sure('Cơm gà đùi'), mon_2: sure('Cơm gà'), topping_2_2: { noul: 0.9 }, topping_2_3: { noul: 0.9 } };
    const r = readJevAnswers(a, out);
    expect(r.lines).toEqual([{ kind: 'product', id: 'p-com', qty: 1, topping_ids: ['t-dua'] }]);
    expect(r.dropped).toEqual([
      { reason: 'sold_out', name: 'Cơm gà đùi' },
      { reason: 'sold_out', name: 'Trứng' },
    ]);

    const noCanh = { ...menu, sold_out: { product_ids: [], topping_ids: ['t-canh'] } };
    const c = readJevAnswers({ so_mon: sure('1'), mon_1: sure('Cơm gà canh') }, noCanh);
    expect(c.lines).toEqual([]);
    expect(c.dropped).toEqual([{ reason: 'sold_out', name: 'Cơm gà canh' }]);
  });

  it('không nói loại đơn / bàn, bàn không có trong quầy ⇒ null; Ship ⇒ delivery', () => {
    const base: JevAnswers = { so_mon: sure('1'), mon_1: sure('Cơm gà') };
    expect(readJevAnswers({ ...base, loai_don: sure(UNSAID), ban: sure(UNSAID) }, menu)).toMatchObject({ dine_type: null, table: null });
    expect(readJevAnswers({ ...base, loai_don: sure('Ship'), ban: sure('Bàn 9') }, menu)).toMatchObject({ dine_type: 'delivery', table: null });
    expect(readJevAnswers({ ...base, loai_don: sure('Mang về') }, menu).dine_type).toBe('takeaway');
    expect(readJevAnswers({ ...base, loai_don: sure('constructor') }, menu).dine_type).toBeNull();
  });

  it('thiếu / hỏng câu trả lời ⇒ không ra món; số lượng lạ ⇒ 1', () => {
    expect(readJevAnswers({}, menu).lines).toEqual([]);
    expect(readJevAnswers({ so_mon: sure('2') }, menu).lines).toEqual([]);
    expect(readJevAnswers({ so_mon: sure('1'), mon_1: sure('Phở') }, menu).lines).toEqual([]);
    expect(readJevAnswers({ so_mon: sure('1'), mon_1: sure('Cơm gà'), sl_1: sure('11') }, menu).lines[0].qty).toBe(1);
    expect(readJevAnswers({ so_mon: sure('9'), ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`mon_${i + 1}`, sure('Cơm gà')])) }, menu).lines).toHaveLength(MAX_SLOTS);
  });
});
