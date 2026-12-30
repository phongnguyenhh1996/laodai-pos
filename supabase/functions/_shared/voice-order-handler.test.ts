import { describe, expect, it, vi } from 'vitest';
import { JEV_URL, MAX_AUDIO_BYTES, MAX_TEXT_BODY_BYTES, STT_BASE, STT_USE_PROMPT, handleVoiceOrder, type VoiceContext, type VoiceOrderDeps } from './voice-order-handler';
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
/** Không bao giờ trả lời: chỉ kết thúc khi bị hủy (quá giờ). */
const hang: Upstream = (init) =>
  new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

function setup(opts: { stt?: Upstream; jev?: Upstream; deps?: Partial<VoiceOrderDeps> } = {}) {
  const stt = vi.fn(opts.stt ?? ok({ text: '  hai cơm gà thêm trứng, bàn 5  ' }));
  const jev = vi.fn(opts.jev ?? ok({ answers: ANSWERS }));
  const log = vi.fn();
  const deps: VoiceOrderDeps = {
    loadContext: async (auth) => contexts[auth] ?? { status: 'forbidden' },
    sttKey: 'gsk_test',
    jevKey: 'ts_test',
    fetch: async (input, init = {}) => {
      const url = String(input);
      if (url === `${STT_BASE}/audio/transcriptions`) return stt(init);
      if (url === JEV_URL) return jev(init);
      throw new Error(`unexpected ${url}`);
    },
    sttTimeoutMs: 30,
    jevTimeoutMs: 30,
    log,
    ...opts.deps,
  };
  return { deps, stt, jev, log };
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

describe('voice-order', () => {
  it('tablet có ca mở: gửi file sang STT (kèm prompt menu), chữ sang Jev, trả dòng giỏ + chữ nghe được', async () => {
    const { deps, stt, jev } = setup();
    const { status, body } = await call(request(), deps);
    expect(status).toBe(200);
    expect(body).toEqual({
      text: 'hai cơm gà thêm trứng, bàn 5',
      stt: 'groq',
      lines: [{ kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung'] }],
      dropped: [],
      dine_type: 'dinein',
      table: '5',
    });

    const sttInit = stt.mock.calls[0][0];
    expect(sttInit.headers).toEqual({ authorization: 'Bearer gsk_test' });
    const form = sttInit.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3');
    expect(form.get('language')).toBe('vi');
    expect(form.get('temperature')).toBe('0');
    expect(form.get('prompt')).toBe(STT_USE_PROMPT ? 'Bàn số 5, 2 cơm gà, 1 trứng.' : null);
    expect((form.get('file') as File).size).toBe(2000);
    expect((form.get('file') as File).name).toBe('voice.m4a');

    const jevInit = jev.mock.calls[0][0];
    expect((jevInit.headers as Record<string, string>).authorization).toBe('Bearer ts_test');
    expect(JSON.parse(jevInit.body as string).state.cau_khach_goi).toBe('hai cơm gà thêm trứng, bàn 5');
  });

  it('từ chối phiên không phải tablet (anon / không có token) và ca đã đóng, không gọi STT', async () => {
    const { deps, stt } = setup();
    expect(await call(request({ auth: '' }), deps)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await call(request({ auth: 'Bearer anon-key' }), deps)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await call(request({ auth: 'Bearer closed-jwt' }), deps)).toEqual({ status: 409, body: { error: 'shift_closed' } });
    expect(stt).not.toHaveBeenCalled();
  });

  it('file quá 1 MB, sai kiểu, thiếu file ⇒ từ chối, không gọi STT', async () => {
    const { deps, stt } = setup();
    expect(await call(request({ size: MAX_AUDIO_BYTES + 1 }), deps)).toEqual({ status: 413, body: { error: 'audio_too_large' } });
    expect(await call(request({ size: MAX_AUDIO_BYTES }), setup().deps)).toMatchObject({ status: 200 });
    expect(await call(request({ type: 'audio/wav' }), deps)).toEqual({ status: 415, body: { error: 'audio_type' } });
    expect(await call(request({ noFile: true }), deps)).toEqual({ status: 400, body: { error: 'bad_audio' } });
    expect(await call(request({ size: 0 }), deps)).toEqual({ status: 400, body: { error: 'bad_audio' } });
    expect(stt).not.toHaveBeenCalled();
  });

  it('file ghi trên trình duyệt (webm / ogg, có codecs) ⇒ nhận, đặt đuôi tên file theo kiểu', async () => {
    for (const [type, name] of [
      ['audio/webm;codecs=opus', 'voice.webm'],
      ['audio/ogg; codecs=opus', 'voice.ogg'],
      ['audio/mp4', 'voice.m4a'],
    ]) {
      const { deps, stt } = setup();
      expect(await call(request({ type }), deps)).toMatchObject({ status: 200 });
      expect(((stt.mock.calls[0][0].body as FormData).get('file') as File).name).toBe(name);
    }
  });

  it('STT trả chữ rỗng ⇒ không gọi Jev', async () => {
    const { deps, jev } = setup({ stt: ok({ text: '   ' }) });
    expect(await call(request(), deps)).toEqual({ status: 422, body: { error: 'empty_transcript' } });
    expect(jev).not.toHaveBeenCalled();
  });

  it('chữ STT dài được cắt còn 300 ký tự trước khi gửi Jev', async () => {
    const { deps, jev } = setup({ stt: ok({ text: 'x'.repeat(500) }) });
    const { body } = await call(request(), deps);
    expect(body.text).toHaveLength(300);
    expect(JSON.parse(jev.mock.calls[0][0].body as string).state.cau_khach_goi).toHaveLength(300);
  });

  it('STT / Jev quá giờ ⇒ 504; lỗi HTTP / mạng / thiếu answers ⇒ 502', async () => {
    expect(await call(request(), setup({ stt: hang }).deps)).toEqual({ status: 504, body: { error: 'stt_timeout' } });
    expect(await call(request(), setup({ jev: hang }).deps)).toEqual({ status: 504, body: { error: 'jev_timeout' } });
    const http500: Upstream = async () => new Response('boom', { status: 500 });
    expect(await call(request(), setup({ stt: http500 }).deps)).toEqual({ status: 502, body: { error: 'stt_failed' } });
    expect(await call(request(), setup({ jev: http500 }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
    const offline: Upstream = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await call(request(), setup({ jev: offline }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
    expect(await call(request(), setup({ jev: ok({ detail: 'x' }) }).deps)).toEqual({ status: 502, body: { error: 'jev_failed' } });
  });

  it('không ra món nào ⇒ 200 với lines rỗng (tablet không lưu)', async () => {
    const { deps } = setup({ jev: ok({ answers: { goi_1: { noul: 0.4 } } }) });
    expect((await call(request(), deps)).body).toMatchObject({ lines: [], dropped: [{ reason: 'unclear', name: 'Cơm gà' }] });
  });

  it('thiếu secret ⇒ not_configured; sai method ⇒ 405; OPTIONS trả CORS', async () => {
    expect(await call(request(), setup({ deps: { jevKey: undefined } }).deps)).toEqual({ status: 500, body: { error: 'not_configured' } });
    expect(await call(request({ method: 'GET' }), setup().deps)).toEqual({ status: 405, body: { error: 'method_not_allowed' } });
    const res = await handleVoiceOrder(new Request('http://localhost/', { method: 'OPTIONS' }), setup().deps);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
  });

  it('log lỗi không bao giờ chứa chữ nghe được', async () => {
    const { deps, log } = setup({ stt: ok({ text: 'bí mật cơm gà' }), jev: async () => new Response('x', { status: 503 }) });
    await call(request(), deps);
    expect(log).toHaveBeenCalledWith('jev_failed: HTTP 503');
    for (const [msg] of log.mock.calls) expect(String(msg)).not.toContain('bí mật');
  });

  it('bật debug: mỗi lần nói một bản tóm tắt (chữ, câu trả lời Jev, kết quả); Jev lỗi ⇒ chữ + mã lỗi', async () => {
    const debug = vi.fn();
    const { deps } = setup({ deps: { debug } });
    await call(request(), deps);
    expect(debug).toHaveBeenCalledWith({
      text: 'hai cơm gà thêm trứng, bàn 5',
      stt: 'groq',
      jev: [{ mon: 'Cơm gà', goi: 0.95, sl: '2', topping: { Trứng: 0.9 } }],
      loai_don: { choice: 'Tại chỗ', confidence: 0.95 },
      ban: { choice: 'Bàn 5', confidence: 0.95 },
      result: { lines: [{ kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung'] }], dropped: [], dine_type: 'dinein', table: '5' },
    });

    const failed = vi.fn();
    const bad = setup({ jev: async () => new Response('x', { status: 503 }), deps: { debug: failed } });
    await call(request(), bad.deps);
    expect(failed).toHaveBeenCalledWith({ text: 'hai cơm gà thêm trứng, bàn 5', stt: 'groq', error: 'jev_failed' });
  });
});

/** Body JSON `{ text }`: máy đã tự nhận giọng (ADR 0013). `body` là chuỗi để thử cả JSON hỏng. */
function textRequest(body: unknown, opts: { auth?: string; raw?: boolean } = {}) {
  return new Request('http://localhost/functions/v1/voice-order', {
    method: 'POST',
    headers: { Authorization: opts.auth ?? TOKEN, 'Content-Type': 'application/json' },
    body: opts.raw ? (body as string) : JSON.stringify(body),
  });
}

describe('voice-order nhận chữ máy đã nhận', () => {
  it('có text ⇒ không gọi STT, hỏi thẳng Jev, trả stt: device', async () => {
    const { deps, stt, jev } = setup();
    const { status, body } = await call(textRequest({ text: '  hai cơm gà thêm trứng, bàn 5 ' }), deps);
    expect(status).toBe(200);
    expect(body).toEqual({
      text: 'hai cơm gà thêm trứng, bàn 5',
      stt: 'device',
      lines: [{ kind: 'product', id: 'p-com', qty: 2, topping_ids: ['t-trung'] }],
      dropped: [],
      dine_type: 'dinein',
      table: '5',
    });
    expect(stt).not.toHaveBeenCalled();
    expect(JSON.parse(jev.mock.calls[0][0].body as string).state.cau_khach_goi).toBe('hai cơm gà thêm trứng, bàn 5');
  });

  it('không cần secret Groq; thiếu secret Jev ⇒ not_configured', async () => {
    expect(await call(textRequest({ text: 'hai cơm gà' }), setup({ deps: { sttKey: undefined } }).deps)).toMatchObject({ status: 200 });
    expect(await call(textRequest({ text: 'hai cơm gà' }), setup({ deps: { jevKey: undefined } }).deps)).toEqual({
      status: 500,
      body: { error: 'not_configured' },
    });
  });

  it('text rỗng / chỉ khoảng trắng ⇒ empty_transcript, không gọi Jev', async () => {
    const { deps, jev } = setup();
    expect(await call(textRequest({ text: '' }), deps)).toEqual({ status: 422, body: { error: 'empty_transcript' } });
    expect(await call(textRequest({ text: '   ' }), deps)).toEqual({ status: 422, body: { error: 'empty_transcript' } });
    expect(jev).not.toHaveBeenCalled();
  });

  it('text dài được cắt còn 300 ký tự trước khi gửi Jev', async () => {
    const { deps, jev } = setup();
    const { body } = await call(textRequest({ text: 'x'.repeat(500) }), deps);
    expect(body.text).toHaveLength(300);
    expect(JSON.parse(jev.mock.calls[0][0].body as string).state.cau_khach_goi).toHaveLength(300);
  });

  it('sai kiểu / thiếu text / JSON hỏng / body quá lớn ⇒ bad_text, không gọi STT lẫn Jev', async () => {
    const { deps, stt, jev } = setup();
    const bad = { status: 400, body: { error: 'bad_text' } };
    expect(await call(textRequest({ text: 42 }), deps)).toEqual(bad);
    expect(await call(textRequest({ text: ['hai cơm gà'] }), deps)).toEqual(bad);
    expect(await call(textRequest({}), deps)).toEqual(bad);
    expect(await call(textRequest(null), deps)).toEqual(bad);
    expect(await call(textRequest('{"text": "hai', { raw: true }), deps)).toEqual(bad);
    expect(await call(textRequest({ text: 'x'.repeat(MAX_TEXT_BODY_BYTES) }), deps)).toEqual(bad);
    expect(stt).not.toHaveBeenCalled();
    expect(jev).not.toHaveBeenCalled();
  });

  it('vẫn kiểm phiên tablet và ca mở như đường audio', async () => {
    const { deps, jev } = setup();
    expect(await call(textRequest({ text: 'hai cơm gà' }, { auth: 'Bearer anon-key' }), deps)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await call(textRequest({ text: 'hai cơm gà' }, { auth: 'Bearer closed-jwt' }), deps)).toEqual({ status: 409, body: { error: 'shift_closed' } });
    expect(jev).not.toHaveBeenCalled();
  });

  it('log lỗi không chứa chữ; debug ghi stt: device', async () => {
    const debug = vi.fn();
    const { deps, log } = setup({ jev: async () => new Response('x', { status: 503 }), deps: { debug } });
    await call(textRequest({ text: 'bí mật cơm gà' }), deps);
    for (const [msg] of log.mock.calls) expect(String(msg)).not.toContain('bí mật');
    expect(debug).toHaveBeenCalledWith({ text: 'bí mật cơm gà', stt: 'device', error: 'jev_failed' });
  });
});
