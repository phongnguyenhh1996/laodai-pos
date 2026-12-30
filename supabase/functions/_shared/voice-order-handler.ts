// Edge function `voice-order` (docs/plans/goi-mon-giong-noi.md ticket 4, ADR 0011, ADR 0013), phần HTTP.
// Hai kiểu body:
// - JSON `{ text }`: máy đã tự nhận giọng (TinyASR) ⇒ bỏ qua STT, hỏi thẳng Jev. Trả `stt: 'device'`.
// - multipart, trường `audio`: dự phòng ⇒ STT (Groq Whisper) ⇒ Jev. Trả `stt: 'groq'`.
// Cả hai trả dòng giỏ + phần bị bỏ + chữ nghe được.
// Xác thực / đọc menu / fetch được tiêm vào (index.ts nối Supabase thật) để test bằng vitest với STT + Jev giả.
// Không lưu file ghi âm. Chữ nghe được chỉ ra log khi bật `debug` (index.ts), không kèm thông tin nhân viên (ADR 0011).
import {
  buildJevRequest,
  clipText,
  readJevAnswers,
  sttPrompt,
  voiceDebug,
  VoiceMenuTooLongError,
  type VoiceDebug,
  type JevAnswers,
  type VoiceMenu,
  type VoiceUnderstanding,
} from './voice-order.ts';

/** Nhà cung cấp STT chuẩn OpenAI `POST {base}/audio/transcriptions`. Đổi nhà cung cấp: đổi hằng số + secret `STT_API_KEY`. */
export const STT_BASE = 'https://api.groq.com/openai/v1';
export const STT_MODEL = 'whisper-large-v3';
/** Gửi câu gọi món mẫu (tên món của quầy) làm `prompt` cho STT. Tắt: đổi thành false. */
export const STT_USE_PROMPT = true;
export const JEV_URL = 'https://api.typesafe.ai/v1/systemone';
export const STT_TIMEOUT_MS = 10_000;
export const JEV_TIMEOUT_MS = 6_000;
/** 30 giây ở 32 kbps ≈ 120 KB; 1 MB là trần. */
export const MAX_AUDIO_BYTES = 1024 * 1024;
/** Kiểu file nhận được ⇒ đuôi tên file gửi STT (Groq đoán định dạng theo đuôi). App Android: m4a; trình duyệt: webm (Chrome) / mp4 (Safari) / ogg. */
export const AUDIO_TYPES: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };
/** Body JSON `{ text }`: chữ chỉ giữ MAX_TEXT ký tự, nên body lớn hơn mức này là sai. */
export const MAX_TEXT_BODY_BYTES = 16 * 1024;

/** Chữ do đâu ra: máy tự nhận (TinyASR, ADR 0013) hay Groq trên server (dự phòng). */
export type VoiceStt = 'device' | 'groq';

/** Phiên gọi function: không phải tablet ⇒ forbidden; tablet chưa mở ca ⇒ shift_closed; còn lại ⇒ menu của quầy. */
export type VoiceContext = { status: 'forbidden' } | { status: 'shift_closed' } | { status: 'ok'; menu: VoiceMenu };

export interface VoiceOrderDeps {
  /** Đọc phiên từ header Authorization, ca đang mở và menu quầy (bằng chính phiên đó, qua RLS). */
  loadContext(authorization: string): Promise<VoiceContext>;
  sttKey: string | undefined;
  jevKey: string | undefined;
  fetch: typeof fetch;
  sttTimeoutMs?: number;
  jevTimeoutMs?: number;
  /** Ghi lỗi (chỉ mã lỗi / HTTP status, không bao giờ có chữ nghe được). */
  log?: (msg: string) => void;
  /** Bật khi cần xem Groq hay Jev sai: mỗi lần nói một bản tóm tắt (chữ nghe được, câu trả lời Jev, kết quả). */
  debug?: (entry: VoiceDebug) => void;
}

export type VoiceOrderError =
  | 'method_not_allowed'
  | 'forbidden'
  | 'shift_closed'
  | 'bad_audio'
  | 'bad_text'
  | 'audio_type'
  | 'audio_too_large'
  | 'not_configured'
  | 'menu_too_long'
  | 'stt_failed'
  | 'stt_timeout'
  | 'empty_transcript'
  | 'jev_failed'
  | 'jev_timeout';

/** Trả về khi thành công. `text` chỉ để hiện trong toast, không lưu. `stt` để log / debug. */
export interface VoiceOrderResponse extends VoiceUnderstanding {
  text: string;
  stt: VoiceStt;
}

const STATUS: Record<VoiceOrderError, number> = {
  method_not_allowed: 405,
  forbidden: 403,
  shift_closed: 409,
  bad_audio: 400,
  bad_text: 400,
  audio_type: 415,
  audio_too_large: 413,
  not_configured: 500,
  menu_too_long: 500,
  stt_failed: 502,
  stt_timeout: 504,
  empty_transcript: 422,
  jev_failed: 502,
  jev_timeout: 504,
};

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

class Fail extends Error {
  constructor(readonly code: VoiceOrderError) {
    super(code);
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS_HEADERS });

/** Gọi `fetch` với hạn giờ; quá giờ ⇒ `timeoutCode`, lỗi mạng / HTTP lỗi / JSON hỏng ⇒ `failCode`. */
async function fetchJson(
  deps: VoiceOrderDeps,
  url: string,
  init: RequestInit,
  ms: number,
  failCode: VoiceOrderError,
  timeoutCode: VoiceOrderError,
): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await deps.fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) {
      deps.log?.(`${failCode}: HTTP ${res.status}`);
      throw new Fail(failCode);
    }
    return await res.json();
  } catch (e) {
    if (e instanceof Fail) throw e;
    if (ctrl.signal.aborted) throw new Fail(timeoutCode);
    deps.log?.(`${failCode}: ${e instanceof Error ? e.name : 'error'}`);
    throw new Fail(failCode);
  } finally {
    clearTimeout(timer);
  }
}

const audioExt = (audio: File) => AUDIO_TYPES[audio.type.split(';')[0].trim().toLowerCase()];

async function readAudio(req: Request): Promise<File> {
  const length = Number(req.headers.get('content-length') ?? 0);
  // Phần đầu / ranh giới multipart chỉ vài trăm byte.
  if (length > MAX_AUDIO_BYTES + 16 * 1024) throw new Fail('audio_too_large');
  const form = await req.formData().catch(() => null);
  const audio = form?.get('audio');
  if (!audio || typeof audio === 'string' || audio.size === 0) throw new Fail('bad_audio');
  if (audio.size > MAX_AUDIO_BYTES) throw new Fail('audio_too_large');
  if (!audioExt(audio)) throw new Fail('audio_type');
  return audio;
}

const isJson = (req: Request) => (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/json';

/** Body `{ text }` do máy tự nhận giọng. Sai kiểu / body hỏng / quá lớn ⇒ bad_text; chữ được cắt còn MAX_TEXT. */
async function readText(req: Request): Promise<string> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_TEXT_BODY_BYTES) throw new Fail('bad_text');
  const raw = await req.text().catch(() => null);
  if (raw === null || raw.length > MAX_TEXT_BODY_BYTES) throw new Fail('bad_text');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Fail('bad_text');
  }
  const text = (body as { text?: unknown } | null)?.text;
  if (typeof text !== 'string') throw new Fail('bad_text');
  return clipText(text);
}

async function transcribe(deps: VoiceOrderDeps, audio: File, menu: VoiceMenu): Promise<string> {
  const body = new FormData();
  body.append('file', audio, `voice.${audioExt(audio)}`);
  body.append('model', STT_MODEL);
  body.append('language', 'vi');
  body.append('temperature', '0');
  body.append('response_format', 'json');
  if (STT_USE_PROMPT) body.append('prompt', sttPrompt(menu));
  const res = await fetchJson(
    deps,
    `${STT_BASE}/audio/transcriptions`,
    { method: 'POST', headers: { authorization: `Bearer ${deps.sttKey}` }, body },
    deps.sttTimeoutMs ?? STT_TIMEOUT_MS,
    'stt_failed',
    'stt_timeout',
  );
  const text = (res as { text?: unknown } | null)?.text;
  return clipText(typeof text === 'string' ? text : '');
}

async function understand(deps: VoiceOrderDeps, text: string, menu: VoiceMenu): Promise<{ result: VoiceUnderstanding; answers: JevAnswers }> {
  let request;
  try {
    request = buildJevRequest(text, menu);
  } catch (e) {
    if (e instanceof VoiceMenuTooLongError) throw new Fail('menu_too_long');
    throw e;
  }
  const res = await fetchJson(
    deps,
    JEV_URL,
    { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.jevKey}` }, body: JSON.stringify(request) },
    deps.jevTimeoutMs ?? JEV_TIMEOUT_MS,
    'jev_failed',
    'jev_timeout',
  );
  const answers = (res as { answers?: unknown } | null)?.answers;
  if (!answers || typeof answers !== 'object') {
    deps.log?.('jev_failed: thiếu answers');
    throw new Fail('jev_failed');
  }
  return { result: readJevAnswers(answers as JevAnswers, menu), answers: answers as JevAnswers };
}

export async function handleVoiceOrder(req: Request, deps: VoiceOrderDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  let text = '';
  let stt: VoiceStt = 'groq';
  try {
    if (req.method !== 'POST') throw new Fail('method_not_allowed');
    stt = isJson(req) ? 'device' : 'groq';
    // 1. Phiên tablet có ca đang mở; menu theo quầy của phiên.
    const ctx = await deps.loadContext(req.headers.get('Authorization') ?? '');
    if (ctx.status !== 'ok') throw new Fail(ctx.status);
    if (!deps.jevKey || (stt === 'groq' && !deps.sttKey)) throw new Fail('not_configured');
    if (stt === 'device') {
      // 2a. Chữ máy đã nhận: không gọi STT.
      text = await readText(req);
    } else {
      // 2b. File ghi âm: chỉ chuyển tiếp sang STT, không lưu.
      const audio = await readAudio(req);
      text = await transcribe(deps, audio, ctx.menu);
    }
    if (!text) throw new Fail('empty_transcript');
    // 3. Chữ ⇒ Jev.
    const { result, answers } = await understand(deps, text, ctx.menu);
    deps.debug?.({ ...voiceDebug(text, answers, ctx.menu, result), stt });
    const response: VoiceOrderResponse = { text, stt, ...result };
    return json(response);
  } catch (e) {
    if (text) deps.debug?.({ text, stt, error: e instanceof Fail ? e.code : 'internal' });
    if (e instanceof Fail) return json({ error: e.code }, STATUS[e.code]);
    deps.log?.(`internal: ${e instanceof Error ? e.name : 'error'}`);
    return json({ error: 'internal' }, 500);
  }
}
