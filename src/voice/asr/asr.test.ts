import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAsr, FakeAsr, isAsrSupported, isGzip, pickWasm, RELAXED_SIMD_PROBE, SIMD_PROBE, type AsrDeps } from './asr';
import { AsrCrashedError, type AsrEngine } from './engine';
import { ASR_FILES, ASR_RETRY_MS } from './files';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // Tự thử lại dùng setTimeout: giả giờ để lần hẹn không chạy lẫn sang test khác.
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const dec = (b: ArrayBuffer) => new TextDecoder().decode(b);
/** File gzip giả: 1f 8b + url. */
const gz = (s: string) => new Uint8Array([0x1f, 0x8b, ...new TextEncoder().encode(s)]).buffer as ArrayBuffer;
/** Nội dung ⇒ khóa đọc được: `gz:<url>` cho file gzip giả, còn lại là chữ. */
const key = (b: ArrayBuffer) => (isGzip(b) ? `gz:${dec(b.slice(2))}` : dec(b));
const GZ_URLS: string[] = [ASR_FILES.model.url, ASR_FILES.vad.url];

/**
 * Wasm = chữ url; mô hình / VAD = gzip giả của url (host tự giải nén ⇒ `hostUnzips`: chữ url).
 * "SHA-256" giả tra theo khóa nội dung; gunzip giả bỏ dấu gzip, thêm tiền tố `unz:`.
 */
function fakeDeps(over: Partial<AsrDeps> = {}, hostUnzips = false) {
  const sha = new Map<string, string>([
    [ASR_FILES.wasm.url, ASR_FILES.wasm.sha256],
    [ASR_FILES.wasmRelaxed.url, ASR_FILES.wasmRelaxed.sha256],
    [`gz:${ASR_FILES.model.url}`, ASR_FILES.model.sha256],
    [`gz:${ASR_FILES.vad.url}`, ASR_FILES.vad.sha256],
    [ASR_FILES.model.url, ASR_FILES.model.rawSha256],
    [ASR_FILES.vad.url, ASR_FILES.vad.rawSha256],
  ]);
  const engine: AsrEngine = { transcribe: vi.fn(async () => 'hai xôi pate'), dispose: vi.fn() };
  /** Hàm nghe "có mạng lại" đã đăng ký; gọi `goOnline()` để giả máy có mạng lại. */
  const online: Array<() => void> = [];
  const deps = {
    hasPlatform: () => true,
    validate: (b: BufferSource) => b === SIMD_PROBE,
    fetchFile: vi.fn(async (url: string) => (GZ_URLS.includes(url) && !hostUnzips ? gz(url) : enc(url))),
    dropFile: vi.fn(async () => undefined),
    pruneFiles: vi.fn(async () => undefined),
    sha256: async (b: ArrayBuffer) => sha.get(key(b)) ?? 'khác',
    gunzip: vi.fn(async (b: ArrayBuffer) => enc(`unz:${dec(b.slice(2))}`)),
    startEngine: vi.fn(async () => engine),
    onOnline: vi.fn((fn: () => void) => {
      online.push(fn);
      return () => undefined;
    }),
    ...over,
  } satisfies AsrDeps;
  return { deps, engine, goOnline: () => online.forEach((fn) => fn()) };
}

describe('hỗ trợ / chọn bản wasm', () => {
  it('cần WASM SIMD và đủ nền (Worker, DecompressionStream, crypto.subtle)', () => {
    expect(isAsrSupported({ hasPlatform: () => true, validate: (b) => b === SIMD_PROBE })).toBe(true);
    expect(isAsrSupported({ hasPlatform: () => true, validate: () => false })).toBe(false);
    expect(isAsrSupported({ hasPlatform: () => false, validate: () => true })).toBe(false);
    expect(createAsr(fakeDeps({ validate: () => false }).deps).status).toBe('unsupported');
  });

  it('có relaxed SIMD ⇒ bản relaxed, không thì bản thường', () => {
    expect(pickWasm({ validate: () => true })).toBe(ASR_FILES.wasmRelaxed);
    expect(pickWasm({ validate: (b) => b !== RELAXED_SIMD_PROBE })).toBe(ASR_FILES.wasm);
  });

  it('đầu dò SIMD là module wasm hợp lệ trong Node (V8 có SIMD + relaxed SIMD)', () => {
    expect(WebAssembly.validate(SIMD_PROBE)).toBe(true);
    expect(WebAssembly.validate(RELAXED_SIMD_PROBE)).toBe(true);
  });
});

describe('createAsr: tải', () => {
  it('idle ⇒ loading ⇒ ready; mô hình + VAD được giải nén, wasm thì không', async () => {
    const { deps } = fakeDeps();
    const asr = createAsr(deps);
    const seen: string[] = [];
    asr.onStatus((s) => seen.push(s));
    expect(asr.status).toBe('idle');
    await expect(asr.load()).resolves.toBe('ready');
    expect(seen).toEqual(['loading', 'ready']);
    const input = vi.mocked(deps.startEngine).mock.calls[0][0];
    expect(dec(input.wasm)).toBe(ASR_FILES.wasm.url);
    expect(dec(input.model)).toBe(`unz:${ASR_FILES.model.url}`);
    expect(dec(input.vad)).toBe(`unz:${ASR_FILES.vad.url}`);
    expect(deps.pruneFiles).toHaveBeenCalledWith([ASR_FILES.wasm.url, ASR_FILES.model.url, ASR_FILES.vad.url]);
  });

  it('host đã tự giải nén file .gz (Content-Encoding: gzip) ⇒ kiểm SHA-256 bản giải nén, không gunzip nữa', async () => {
    const { deps } = fakeDeps({}, true);
    await expect(createAsr(deps).load()).resolves.toBe('ready');
    const input = vi.mocked(deps.startEngine).mock.calls[0][0];
    expect(dec(input.model)).toBe(ASR_FILES.model.url);
    expect(dec(input.vad)).toBe(ASR_FILES.vad.url);
    expect(deps.gunzip).not.toHaveBeenCalled();
  });

  it('gọi load nhiều lần cùng lúc ⇒ chỉ tải một lần; ready rồi thì không tải lại', async () => {
    const { deps } = fakeDeps();
    const asr = createAsr(deps);
    await Promise.all([asr.load(), asr.load()]);
    await asr.load();
    expect(deps.startEngine).toHaveBeenCalledTimes(1);
  });

  it('SHA-256 sai ⇒ failed, xóa file khỏi cache; lần load sau thử lại', async () => {
    let bad = true;
    const { deps } = fakeDeps();
    const asr = createAsr({
      ...deps,
      sha256: async (b) => (bad && key(b) === `gz:${ASR_FILES.model.url}` ? 'sai' : deps.sha256(b)),
    });
    await expect(asr.load()).resolves.toBe('failed');
    expect(deps.dropFile).toHaveBeenCalledWith(ASR_FILES.model.url);
    expect(deps.startEngine).not.toHaveBeenCalled();
    bad = false;
    await expect(asr.load()).resolves.toBe('ready');
  });

  it('tải mạng lỗi / Worker không nạp được ⇒ failed, không ném', async () => {
    const offline = fakeDeps({ fetchFile: async () => Promise.reject(new Error('offline')) }).deps;
    await expect(createAsr(offline).load()).resolves.toBe('failed');
    const broken = fakeDeps({ startEngine: async () => Promise.reject(new Error('tinyasr_load: hỏng')) }).deps;
    await expect(createAsr(broken).load()).resolves.toBe('failed');
  });

  it('unsupported ⇒ load không tải gì', async () => {
    const { deps } = fakeDeps({ hasPlatform: () => false });
    await expect(createAsr(deps).load()).resolves.toBe('unsupported');
    expect(deps.fetchFile).not.toHaveBeenCalled();
  });
});

describe('createAsr: tự thử lại', () => {
  /** Mạng đứt giữa lúc tải mô hình `fails` lần đầu, sau đó tải được. */
  function flaky(fails: number) {
    let left = fails;
    const base = fakeDeps();
    const fetchFile = vi.fn(async (url: string) => {
      if (url === ASR_FILES.model.url && left > 0) {
        left -= 1;
        throw new TypeError('Failed to fetch');
      }
      return base.deps.fetchFile(url);
    });
    return { ...base, deps: { ...base.deps, fetchFile } };
  }
  const modelFetches = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.filter(([u]) => u === ASR_FILES.model.url).length;

  it('tải hỏng ⇒ tự thử lại sau 5 giây, không cần ai gọi load', async () => {
    const { deps } = flaky(1);
    const asr = createAsr(deps);
    await expect(asr.load()).resolves.toBe('failed');
    await vi.advanceTimersByTimeAsync(ASR_RETRY_MS[0] - 1);
    expect(modelFetches(deps.fetchFile)).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(asr.status).toBe('ready');
    expect(modelFetches(deps.fetchFile)).toBe(2);
  });

  it('hỏng liên tiếp ⇒ thử lại lùi dần theo ASR_RETRY_MS, hết lượt thì thôi', async () => {
    const { deps } = flaky(Infinity);
    const asr = createAsr(deps);
    await asr.load();
    for (const ms of ASR_RETRY_MS) await vi.advanceTimersByTimeAsync(ms);
    expect(modelFetches(deps.fetchFile)).toBe(1 + ASR_RETRY_MS.length);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(modelFetches(deps.fetchFile)).toBe(1 + ASR_RETRY_MS.length);
    expect(asr.status).toBe('failed');
  });

  it('có mạng lại ⇒ thử ngay, lại đủ lượt tự thử lại', async () => {
    const { deps, goOnline } = flaky(1 + ASR_RETRY_MS.length);
    const asr = createAsr(deps);
    await asr.load();
    for (const ms of ASR_RETRY_MS) await vi.advanceTimersByTimeAsync(ms);
    expect(asr.status).toBe('failed');
    goOnline();
    await vi.advanceTimersByTimeAsync(0);
    expect(asr.status).toBe('ready');
  });

  it('gọi load trong lúc đang hẹn ⇒ tải ngay, bỏ lần hẹn', async () => {
    const { deps } = flaky(1);
    const asr = createAsr(deps);
    await asr.load();
    await expect(asr.load()).resolves.toBe('ready');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(modelFetches(deps.fetchFile)).toBe(2);
  });

  it('ready / unsupported ⇒ có mạng lại không tải gì', async () => {
    const ok = fakeDeps();
    const asr = createAsr(ok.deps);
    await asr.load();
    ok.goOnline();
    await vi.advanceTimersByTimeAsync(0);
    expect(modelFetches(vi.mocked(ok.deps.fetchFile))).toBe(1);
    const no = fakeDeps({ hasPlatform: () => false });
    createAsr(no.deps);
    expect(no.deps.onOnline).not.toHaveBeenCalled();
  });

  it('Worker chết ⇒ failed rồi tự nạp lại', async () => {
    const { deps, engine } = fakeDeps();
    const asr = createAsr(deps);
    await asr.load();
    vi.mocked(engine.transcribe).mockRejectedValueOnce(new AsrCrashedError('hết RAM'));
    await expect(asr.transcribe(new Float32Array(16), '')).rejects.toBeInstanceOf(AsrCrashedError);
    expect(asr.status).toBe('failed');
    await vi.advanceTimersByTimeAsync(ASR_RETRY_MS[0]);
    expect(asr.status).toBe('ready');
    expect(deps.startEngine).toHaveBeenCalledTimes(2);
  });
});

describe('createAsr: nhận dạng', () => {
  it('chưa ready ⇒ ném; ready ⇒ gọi engine với tiếng Việt', async () => {
    const { deps, engine } = fakeDeps();
    const asr = createAsr(deps);
    await expect(asr.transcribe(new Float32Array(16), 'xôi pate')).rejects.toThrow(/chưa sẵn sàng/);
    await asr.load();
    await expect(asr.transcribe(new Float32Array(16), 'xôi pate')).resolves.toBe('hai xôi pate');
    expect(engine.transcribe).toHaveBeenCalledWith(expect.any(Float32Array), 'xôi pate', 'vi');
  });

  it('lỗi thường ⇒ vẫn ready; Worker chết ⇒ failed, load lại được', async () => {
    const { deps, engine } = fakeDeps();
    const asr = createAsr(deps);
    await asr.load();
    vi.mocked(engine.transcribe).mockRejectedValueOnce(new Error('lỗi lẻ'));
    await expect(asr.transcribe(new Float32Array(16), '')).rejects.toThrow('lỗi lẻ');
    expect(asr.status).toBe('ready');
    vi.mocked(engine.transcribe).mockRejectedValueOnce(new AsrCrashedError('hết RAM'));
    await expect(asr.transcribe(new Float32Array(16), '')).rejects.toBeInstanceOf(AsrCrashedError);
    expect(asr.status).toBe('failed');
    await expect(asr.load()).resolves.toBe('ready');
    expect(deps.startEngine).toHaveBeenCalledTimes(2);
  });
});

describe('FakeAsr', () => {
  it('trả chữ đặt sẵn, lưu ngữ cảnh; không ready thì ném', async () => {
    const asr = new FakeAsr();
    await expect(asr.transcribe(new Float32Array(3), 'ctx')).resolves.toBe('hai xôi pate');
    expect(asr.calls).toEqual([{ samples: 3, context: 'ctx' }]);
    asr.loadsTo = 'unsupported';
    await expect(asr.load()).resolves.toBe('unsupported');
    await expect(asr.transcribe(new Float32Array(3), '')).rejects.toThrow();
  });
});
