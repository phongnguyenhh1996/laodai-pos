import { describe, expect, it, vi } from 'vitest';
import {
  GEMINI_MODEL,
  GEMINI_URL,
  JEV_URL,
  MAX_AUDIO_BYTES,
  STT_BASE,
  STT_USE_PROMPT,
  handleVoiceOrder,
  type VoiceContext,
  type VoiceOrderDeps,
} from './voice-order-handler';
import type { VoiceMenu } from './voice-order';

const menu: VoiceMenu = {
  products: [{ id: 'p-com', name: 'Cơm gà' }],
  toppings: [{ id: 't-trung', name: 'Trứng' }],
  combos: [],
  tables: ['5'],
  sold_out: { product_ids: [], topping_ids: [] },
};

const sure = (choice: string) => ({ choice, confidence: 0.95 });
const ANSWERS = { goi_1: { noul: 0.95 }, sl_1: sure('2'), topping_1_1: { noul: 0.9 }, loai_don: sure('Tại chỗ'), ban: sure('Bàn 5') };

const TOKEN = 'Bearer tablet-jwt';
const contexts: Record<string, VoiceContext> = {
  [TOKEN]: { status: 'ok', menu },
  'Bearer closed-jwt': { status: 'shift_closed' },
};

type Upstream = (init: RequestInit) => Promise<Response>;
const ok = (body: unknown): Upstream => async () => Response.json(body);
/** Câu trả lời REST của Gemini Interactions API: chữ ở `steps[].content[].text`. */
const heard = (text: string): Upstream =>
  ok({ id: 'i-1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] });
const httpStatus = (code: number): Upstream => async () => new Response('x', { status: code });
/** Không bao giờ trả lời: chỉ kết thúc khi bị hủy (quá giờ). */
const hang: Upstream = (init) =>
  new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

function setup(opts: { gemini?: Upstream; groq?: Upstream; jev?: Upstream; deps?: Partial<VoiceOrderDeps> } = {}) {
  const gemini = vi.fn(opts.gemini ?? heard('  hai cơm gà thêm trứng, bàn 5  '));
  const groq = vi.fn(opts.groq ?? ok({ text: '  hai cơm gà thêm trứng, bàn 5  ' }));
  const jev = vi.fn(opts.jev ?? ok({ answers: ANSWERS }));
  const log = vi.fn();
  const deps: VoiceOrderDeps = {
    loadContext: async (auth) => contexts[auth] ?? { status: 'forbidden' },
    geminiKey: 'gem_test',
    groqKey: 'gsk_test',
    jevKey: 'ts_test',
    fetch: async (input, init = {}) => {
      const url = String(input);
      if (url === GEMINI_URL) return gemini(init);
      if (url === `${STT_BASE}/audio/transcriptions`) return groq(init);
      if (url === JEV_URL) return jev(init);
      throw new Error(`unexpected ${url}`);
    },
    sttTimeoutMs: 30,
    jevTimeoutMs: 30,
    log,
    ...opts.deps,
  };
  return { deps, gemini, groq, jev, log };
}

function request(opts: { auth?: string; size?: number; type?: string; method?: string; noFile?: boolean } = {}) {
  const form = new FormData();
  if (!opts.noFile) form.append('audio', new Blob([new Uint8Array(opts.size ?? 2000)], { type: opts.type ?? 'audio/mp4' }), 'voice.m4a');
  const headers: Record<string, string> = {};
  if (opts.auth !== '') headers.Authorization = opts.auth ?? TOKEN;
  const method = opts.method ?? 'POST';
  return new Request('http://localhost/functions/v1/voice-order', { method, headers, body: method === 'POST' ? form : undefined });
}

async function call(req: Request, deps: VoiceOrderDeps) {
  const res = await handleVoiceOrder(req, deps);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const geminiBody = (init: RequestInit) => JSON.parse(init.body as string);
const groqForm = (init: RequestInit) => init.body as FormData;

describe('voice-order', () => {
  it('tablet có ca mở: chỉ gửi file sang Gemini (không kèm tên món), chữ sang Jev, trả dòng giỏ + chữ nghe được; không gọi Groq', async () => {
    const { deps, gemini, groq, jev } = setup();
    const { status, body } = await call(request(), deps);
    expect(status).toBe(200);
    expect(body).toEqual({
      text: 'hai cơm gà thêm trứng, bàn 5',
      lines: [{ kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung'] }],
      dropped: [],
      dine_type: 'dinein',
      table: '5',
    });

    const init = gemini.mock.calls[0][0];
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': 'gem_test' });
    expect(geminiBody(init)).toEqual({
      model: GEMINI_MODEL,
      input: [{ type: 'audio', data: btoa('\0'.repeat(2000)), mime_type: 'audio/m4a' }],
    });
    expect(groq).not.toHaveBeenCalled();

    const jevInit = jev.mock.calls[0][0];
    expect((jevInit.headers as Record<string, string>).authorization).toBe('Bearer ts_test');
    expect(JSON.parse(jevInit.body as string).state.cau_khach_goi).toBe('hai cơm gà thêm trứng, bàn 5');
  });

  it('Gemini trả nhiều đoạn chữ ⇒ nối lại; bỏ qua phần không phải chữ', async () => {
    const gemini = ok({
      steps: [
        { type: 'thought', content: [{ type: 'thought_summary', text: 'bỏ' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'hai cơm gà' }, { type: 'text', text: 'thêm trứng' }] },
      ],
    });
    const { deps, jev } = setup({ gemini });
    expect((await call(request(), deps)).body.text).toBe('hai cơm gà thêm trứng');
    expect(jev).toHaveBeenCalled();
  });

  it('Gemini hết lượt (429) ⇒ gọi Groq (kèm prompt menu), vẫn lưu được', async () => {
    const { deps, gemini, groq, log } = setup({ gemini: httpStatus(429) });
    const { status, body } = await call(request(), deps);
    expect(status).toBe(200);
    expect(body.text).toBe('hai cơm gà thêm trứng, bàn 5');
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('stt: Gemini hết lượt, chuyển Groq');

    const init = groq.mock.calls[0][0];
    expect(init.headers).toEqual({ authorization: 'Bearer gsk_test' });
    const form = groqForm(init);
    expect(form.get('model')).toBe('whisper-large-v3');
    expect(form.get('language')).toBe('vi');
    expect(form.get('temperature')).toBe('0');
    expect(form.get('prompt')).toBe(STT_USE_PROMPT ? 'Bàn số 5, 2 cơm gà, 1 trứng.' : null);
    expect((form.get('file') as File).size).toBe(2000);
    expect((form.get('file') as File).name).toBe('voice.m4a');
  });

  it('Gemini lỗi khác 429 / quá giờ ⇒ báo lỗi, không gọi Groq', async () => {
    for (const [gemini, error, code] of [
      [httpStatus(500), 'stt_failed', 502],
      [httpStatus(400), 'stt_failed', 502],
      [hang, 'stt_timeout', 504],
    ] as const) {
      const { deps, groq } = setup({ gemini });
      expect(await call(request(), deps)).toEqual({ status: code, body: { error } });
      expect(groq).not.toHaveBeenCalled();
    }
  });

  it('Gemini 429 mà không có key Groq ⇒ stt_failed', async () => {
    const { deps } = setup({ gemini: httpStatus(429), deps: { groqKey: undefined } });
    expect(await call(request(), deps)).toEqual({ status: 502, body: { error: 'stt_failed' } });
  });

  it('chưa đặt key Gemini ⇒ gọi thẳng Groq', async () => {
    const { deps, gemini, groq } = setup({ deps: { geminiKey: undefined } });
    expect(await call(request(), deps)).toMatchObject({ status: 200 });
    expect(gemini).not.toHaveBeenCalled();
    expect(groq).toHaveBeenCalledTimes(1);
  });

  it('Gemini và Groq dùng chung một hạn giờ STT', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      // Gemini trả 429 sau khi đã dùng hết 30 ms ⇒ Groq không còn giờ.
      const gemini: Upstream = async () => {
        now = 30;
        return new Response('x', { status: 429 });
      };
      const { deps } = setup({ gemini, groq: hang });
      expect(await call(request(), deps)).toEqual({ status: 504, body: { error: 'stt_timeout' } });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('từ chối phiên không phải tablet (anon / không có token) và ca đã đóng, không gọi STT', async () => {
    const { deps, gemini } = setup();
    expect(await call(request({ auth: '' }), deps)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await call(request({ auth: 'Bearer anon-key' }), deps)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await call(request({ auth: 'Bearer closed-jwt' }), deps)).toEqual({ status: 409, body: { error: 'shift_closed' } });
    expect(gemini).not.toHaveBeenCalled();
  });

  it('file quá 1 MB, sai kiểu, thiếu file ⇒ từ chối, không gọi STT', async () => {
    const { deps, gemini } = setup();
    expect(await call(request({ size: MAX_AUDIO_BYTES + 1 }), deps)).toEqual({ status: 413, body: { error: 'audio_too_large' } });
    expect(await call(request({ size: MAX_AUDIO_BYTES }), setup().deps)).toMatchObject({ status: 200 });
    expect(await call(request({ type: 'audio/wav' }), deps)).toEqual({ status: 415, body: { error: 'audio_type' } });
    expect(await call(request({ noFile: true }), deps)).toEqual({ status: 400, body: { error: 'bad_audio' } });
    expect(await call(request({ size: 0 }), deps)).toEqual({ status: 400, body: { error: 'bad_audio' } });
    expect(gemini).not.toHaveBeenCalled();
  });

  it('file ghi trên trình duyệt (webm / ogg, có codecs) ⇒ nhận; mime gửi Gemini và đuôi tên file gửi Groq theo kiểu', async () => {
    for (const [type, mime, name] of [
      ['audio/webm;codecs=opus', 'audio/webm', 'voice.webm'],
      ['audio/ogg; codecs=opus', 'audio/ogg', 'voice.ogg'],
      ['audio/mp4', 'audio/m4a', 'voice.m4a'],
    ]) {
      const a = setup();
      expect(await call(request({ type }), a.deps)).toMatchObject({ status: 200 });
      expect(geminiBody(a.gemini.mock.calls[0][0]).input[0].mime_type).toBe(mime);
      const b = setup({ gemini: httpStatus(429) });
      expect(await call(request({ type }), b.deps)).toMatchObject({ status: 200 });
      expect((groqForm(b.groq.mock.calls[0][0]).get('file') as File).name).toBe(name);
    }
  });

  it('STT trả chữ rỗng (Gemini hay Groq) ⇒ không gọi Jev', async () => {
    for (const opts of [{ gemini: heard('   ') }, { gemini: ok({ steps: [] }) }, { gemini: httpStatus(429), groq: ok({ text: '  ' }) }]) {
      const { deps, jev } = setup(opts);
      expect(await call(request(), deps)).toEqual({ status: 422, body: { error: 'empty_transcript' } });
      expect(jev).not.toHaveBeenCalled();
    }
  });

  it('chữ STT dài được cắt còn 300 ký tự trước khi gửi Jev', async () => {
    const { deps, jev } = setup({ gemini: heard('x'.repeat(500)) });
    const { body } = await call(request(), deps);
    expect(body.text).toHaveLength(300);
    expect(JSON.parse(jev.mock.calls[0][0].body as string).state.cau_khach_goi).toHaveLength(300);
  });

  it('Groq / Jev quá giờ ⇒ 504; lỗi HTTP / mạng / thiếu answers ⇒ 502', async () => {
    expect(await call(request(), setup({ gemini: httpStatus(429), groq: hang }).deps)).toEqual({ status: 504, body: { error: 'stt_timeout' } });
    expect(await call(request(), setup({ jev: hang }).deps)).toEqual({ status: 504, body: { error: 'jev_timeout' } });
    expect(await call(request(), setup({ gemini: httpStatus(429), groq: httpStatus(500) }).deps)).toEqual({
      status: 502,
      body: { error: 'stt_failed' },
    });
    expect(await call(request(), setup({ jev: httpStatus(500) }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
    const offline: Upstream = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await call(request(), setup({ gemini: offline }).deps)).toEqual({ status: 502, body: { error: 'stt_failed' } });
    expect(await call(request(), setup({ jev: offline }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
    expect(await call(request(), setup({ jev: ok({ detail: 'x' }) }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
  });

  it('không ra món nào ⇒ 200 với lines rỗng (tablet không lưu)', async () => {
    const { deps } = setup({ jev: ok({ answers: { goi_1: { noul: 0.4 } } }) });
    expect((await call(request(), deps)).body).toMatchObject({ lines: [], dropped: [{ reason: 'unclear', name: 'Cơm gà' }] });
  });

  it('thiếu secret ⇒ not_configured; sai method ⇒ 405; OPTIONS trả CORS', async () => {
    expect(await call(request(), setup({ deps: { jevKey: undefined } }).deps)).toEqual({ status: 500, body: { error: 'not_configured' } });
    expect(await call(request(), setup({ deps: { geminiKey: undefined, groqKey: undefined } }).deps)).toEqual({
      status: 500,
      body: { error: 'not_configured' },
    });
    expect(await call(request({ method: 'GET' }), setup().deps)).toEqual({ status: 405, body: { error: 'method_not_allowed' } });
    const res = await handleVoiceOrder(new Request('http://localhost/', { method: 'OPTIONS' }), setup().deps);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
  });

  it('log lỗi không bao giờ chứa chữ nghe được', async () => {
    const { deps, log } = setup({ gemini: heard('bí mật cơm gà'), jev: httpStatus(503) });
    await call(request(), deps);
    expect(log).toHaveBeenCalledWith('jev_failed: HTTP 503');
    for (const [msg] of log.mock.calls) expect(String(msg)).not.toContain('bí mật');
  });

  it('bật debug: mỗi lần nói một bản tóm tắt (chữ, dịch vụ STT, câu trả lời Jev, kết quả); Jev lỗi ⇒ chữ + mã lỗi', async () => {
    const debug = vi.fn();
    const { deps } = setup({ deps: { debug } });
    await call(request(), deps);
    expect(debug).toHaveBeenCalledWith({
      text: 'hai cơm gà thêm trứng, bàn 5',
      stt: 'gemini',
      jev: [{ mon: 'Cơm gà', goi: 0.95, sl: '2', topping: { Trứng: 0.9 } }],
      loai_don: { choice: 'Tại chỗ', confidence: 0.95 },
      ban: { choice: 'Bàn 5', confidence: 0.95 },
      result: { lines: [{ kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung'] }], dropped: [], dine_type: 'dinein', table: '5' },
    });

    const failed = vi.fn();
    const bad = setup({ gemini: httpStatus(429), jev: httpStatus(503), deps: { debug: failed } });
    await call(request(), bad.deps);
    expect(failed).toHaveBeenCalledWith({ text: 'hai cơm gà thêm trứng, bàn 5', stt: 'groq', error: 'jev_failed' });
  });
});
