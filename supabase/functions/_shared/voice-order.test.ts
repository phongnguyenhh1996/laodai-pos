import { describe, expect, it } from 'vitest';
import {
  MAX_CHOICES,
  MAX_STT_PROMPT,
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
  it('câu gọi món mẫu như nói thật ở quầy: mở bằng bàn, rồi mang về, rồi ship; dùng tên món, combo, topping của quầy', () => {
    expect(sttPrompt(menu)).toBe('Bàn số 1, 2 cơm gà, 1 cơm gà đùi, 3 cơm gà canh, 1 canh. 2 trứng, 1 dưa góp mang về.');
  });

  it('giữ giá trong tên (viết thường k), các loại chỉ khác giá chỉ lấy loại đầu', () => {
    const priced: VoiceMenu = {
      ...menu,
      products: [
        { id: 'a', name: 'Cơm gà xối mỡ 55k' },
        { id: 'b', name: 'Cơm gà xối mỡ 50k' },
        { id: 'c', name: 'Gà nguyên con 210K' },
      ],
      combos: [],
      toppings: [],
    };
    expect(sttPrompt(priced)).toBe('Bàn số 1, 2 cơm gà xối mỡ 55k, 1 gà nguyên con 210k.');
  });

  it('không có tên món, không có bàn ⇒ vẫn gợi ý mang về / ship', () => {
    expect(sttPrompt({ ...menu, products: [], combos: [], toppings: [], tables: [] })).toBe('Mang về. 1 đơn ship.');
  });

  it(`menu dài ⇒ bỏ bớt tên ở cuối cho vừa ${MAX_STT_PROMPT} ký tự, câu sau xoay vòng ship và bàn kế tiếp`, () => {
    const long: VoiceMenu = {
      ...menu,
      products: Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `Món số ${i} ${30 + (i % 3) * 5}k` })),
      combos: [],
      toppings: [],
    };
    const prompt = sttPrompt(long);
    expect(prompt.length).toBeLessThanOrEqual(MAX_STT_PROMPT);
    expect(prompt.startsWith('Bàn số 1, 2 món số 0 30k, 1 món số 1 35k, 3 món số 2 40k, 1 món số 3 30k. 2 món số 4 35k,')).toBe(true);
    expect(prompt).toContain('mang về. 1 đơn ship, 2 món số 8');
    expect(prompt).toContain('. Bàn số 2, 2 món số 12');
    expect(prompt).not.toContain('món số 59');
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

  it('mỗi món / combo một noul "có gọi", một câu số phần 1–10, một noul cho mỗi topping; không hỏi đếm món', () => {
    const keys = Object.keys(req.questions);
    expect(keys.filter((k) => k.startsWith('goi_'))).toEqual(['goi_1', 'goi_2', 'goi_3']);
    expect(req.questions.goi_2).toMatchObject({ type: 'noul', instructions: 'Khách gọi Cơm gà đùi trong `cau_khach_goi`.' });
    expect(Object.keys(req.questions.sl_3.criteria)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(req.questions.sl_3.instructions).toBe('Khách gọi bao nhiêu phần Cơm gà canh trong `cau_khach_goi`?');
    expect(keys.filter((k) => k.startsWith('topping_'))).toHaveLength(3 * 3);
    expect(req.questions.topping_2_2).toMatchObject({ type: 'noul', instructions: 'Khách muốn thêm Trứng vào Cơm gà đùi trong `cau_khach_goi`.' });
    expect(keys).not.toContain('so_mon');
  });

  it('tên món nằm trong tên món / combo khác ⇒ tiêu chí "không" nêu món dễ nhầm', () => {
    expect(req.questions.goi_1.criteria.false).toBe('Khách không gọi Cơm gà, hoặc chỉ gọi Cơm gà đùi / Cơm gà canh');
    expect(req.questions.goi_2.criteria.false).toBe('Khách không nhắc tới Cơm gà đùi');
  });

  it('loại đơn và bàn có lựa chọn "không nói"; câu hỏi nhắc trường state trong dấu `', () => {
    expect(Object.keys(req.questions.loai_don.criteria)).toEqual(['Tại chỗ', 'Mang về', 'Ship', UNSAID]);
    expect(Object.keys(req.questions.ban.criteria)).toEqual(['Bàn 1', 'Bàn 2', 'Bàn 5', UNSAID]);
    for (const q of Object.values(req.questions)) expect(q.instructions).toContain('`cau_khach_goi`');
  });

  it('tên trùng giữa món và combo chỉ xuất hiện một lần', () => {
    const dup = { ...menu, combos: [...menu.combos, { id: 'c-x', name: 'Cơm gà', product_id: 'p-com', topping_ids: [] }] };
    expect(Object.keys(buildJevRequest('x', dup).questions).filter((k) => k.startsWith('goi_'))).toHaveLength(3);
  });

  it('quá 255 bàn ⇒ lỗi cấu hình; menu dài không giới hạn', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Món ${i}` }));
    expect(() => buildJevRequest('x', { ...menu, products: many(MAX_CHOICES + 10), combos: [] })).not.toThrow();
    const tables = Array.from({ length: MAX_CHOICES }, (_, i) => String(i + 1));
    expect(() => buildJevRequest('x', { ...menu, tables })).toThrow(VoiceMenuTooLongError);
  });
});

describe('readJevAnswers', () => {
  // goi_1 = Cơm gà, goi_2 = Cơm gà đùi, goi_3 = Cơm gà canh; topping_k_1 Canh, _2 Trứng, _3 Dưa góp.
  const yes = { noul: 0.9 };

  it('đọc món, số lượng, topping, loại đơn, bàn', () => {
    const a: JevAnswers = {
      goi_1: yes,
      sl_1: sure('2'),
      topping_1_2: { noul: 0.9 },
      topping_1_3: { noul: 0.5 },
      goi_2: { noul: 0.5 },
      sl_2: sure('1'),
      topping_2_2: { noul: 0.49 },
      goi_3: { noul: 0.1 },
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

  it('noul "có gọi" < 0,3 ⇒ không gọi, không báo; 0,3 đến dưới 0,5 ⇒ bỏ dòng, báo tên món không rõ', () => {
    const a: JevAnswers = { goi_1: { noul: 0.49 }, goi_2: yes, goi_3: { noul: 0.29 } };
    const r = readJevAnswers(a, menu);
    expect(r.lines.map((l) => l.id)).toEqual(['p-dui']);
    expect(r.dropped).toEqual([{ reason: 'unclear', name: 'Cơm gà' }]);
  });

  it('chỉ đọc số phần / topping của món được gọi', () => {
    const a: JevAnswers = { goi_2: yes, sl_1: sure('5'), topping_1_2: yes };
    expect(readJevAnswers(a, menu).lines).toEqual([{ kind: 'product', id: 'p-dui', qty: 1, topping_ids: [] }]);
  });

  it('combo: lấy đúng combo, topping có sẵn trong combo không thêm lần nữa', () => {
    const a: JevAnswers = { goi_3: yes, sl_3: sure('3'), topping_3_1: { noul: 0.99 }, topping_3_2: { noul: 0.8 } };
    expect(readJevAnswers(a, menu).lines).toEqual([{ kind: 'combo', id: 'c-canh', qty: 3, topping_ids: ['t-trung'] }]);
  });

  it('món hết ⇒ bỏ dòng; combo có món chính / topping hết ⇒ bỏ combo; topping hết ⇒ chỉ bỏ topping', () => {
    const out = { ...menu, sold_out: { product_ids: ['p-dui'], topping_ids: ['t-trung'] } };
    const a: JevAnswers = { goi_2: yes, goi_1: yes, topping_1_2: { noul: 0.9 }, topping_1_3: { noul: 0.9 } };
    const r = readJevAnswers(a, out);
    expect(r.lines).toEqual([{ kind: 'product', id: 'p-com', qty: 1, topping_ids: ['t-dua'] }]);
    expect(r.dropped).toEqual([
      { reason: 'sold_out', name: 'Trứng' },
      { reason: 'sold_out', name: 'Cơm gà đùi' },
    ]);

    const noCanh = { ...menu, sold_out: { product_ids: [], topping_ids: ['t-canh'] } };
    const c = readJevAnswers({ goi_3: yes }, noCanh);
    expect(c.lines).toEqual([]);
    expect(c.dropped).toEqual([{ reason: 'sold_out', name: 'Cơm gà canh' }]);
  });

  it('không nói loại đơn / bàn, bàn không có trong quầy ⇒ null; Ship ⇒ delivery', () => {
    const base: JevAnswers = { goi_1: yes };
    expect(readJevAnswers({ ...base, loai_don: sure(UNSAID), ban: sure(UNSAID) }, menu)).toMatchObject({ dine_type: null, table: null });
    expect(readJevAnswers({ ...base, loai_don: sure('Ship'), ban: sure('Bàn 9') }, menu)).toMatchObject({ dine_type: 'delivery', table: null });
    expect(readJevAnswers({ ...base, loai_don: sure('Mang về') }, menu).dine_type).toBe('takeaway');
    expect(readJevAnswers({ ...base, loai_don: sure('constructor') }, menu).dine_type).toBeNull();
  });

  it('thiếu / hỏng câu trả lời ⇒ không ra món; số lượng lạ ⇒ 1', () => {
    expect(readJevAnswers({}, menu).lines).toEqual([]);
    expect(readJevAnswers({ goi_9: yes }, menu).lines).toEqual([]);
    expect(readJevAnswers({ goi_1: yes, sl_1: sure('11') }, menu).lines[0].qty).toBe(1);
  });
});
