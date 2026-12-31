/**
 * Nhận giọng trên máy (ADR 0013, SPEC 4.12): tải nền wasm + mô hình TinyASR, kiểm SHA-256, giữ trong Cache Storage,
 * chạy trong Worker. Máy không chạy được (không có WASM SIMD, Worker, ...) ⇒ `unsupported`, gọi món đi Groq như cũ.
 *
 * Trạng thái: `idle` (chưa tải) ⇒ `loading` ⇒ `ready` | `failed` (tải / kiểm / nạp lỗi, hoặc Worker chết);
 * hoặc `unsupported` (không bao giờ đổi). `failed` ⇒ tự thử lại sau `ASR_RETRY_MS`, khi có mạng lại, hoặc khi `load()`.
 */
import { AsrCrashedError, startWorkerEngine, type AsrEngine, type AsrEngineInput } from './engine';
import { ASR_FILES, ASR_LANG, ASR_RETRY_MS, type AsrFile, type AsrGzipFile } from './files';

export type AsrStatus = 'idle' | 'loading' | 'ready' | 'unsupported' | 'failed';

export interface Asr {
  readonly status: AsrStatus;
  /** Gọi mỗi lần đổi trạng thái. Trả hàm hủy. */
  onStatus(fn: (status: AsrStatus) => void): () => void;
  /** Tải nền + nạp. Đang tải / `ready` / `unsupported` ⇒ không làm gì thêm. Không bao giờ ném lỗi. */
  load(): Promise<AsrStatus>;
  /** PCM 16 kHz mono (`toPcm16k`) ⇒ chữ (có thể rỗng). Chỉ gọi khi `ready`; lỗi thì ném. */
  transcribe(pcm16k: Float32Array, context: string): Promise<string>;
}

/** Phần phụ thuộc trình duyệt; test thay bằng bản giả. */
export interface AsrDeps {
  /** Có Worker, `DecompressionStream`, `crypto.subtle`, WebAssembly. */
  hasPlatform(): boolean;
  /** `WebAssembly.validate`. */
  validate(bytes: BufferSource): boolean;
  /** Đọc file, ưu tiên Cache Storage; tải mạng thì lưu lại. */
  fetchFile(url: string): Promise<ArrayBuffer>;
  /** Xóa file khỏi Cache Storage (SHA-256 sai). */
  dropFile(url: string): Promise<void>;
  /** Xóa mọi file cũ trong Cache Storage không còn trong danh sách. */
  pruneFiles(keep: readonly string[]): Promise<void>;
  sha256(data: ArrayBuffer): Promise<string>;
  gunzip(data: ArrayBuffer): Promise<ArrayBuffer>;
  startEngine(input: AsrEngineInput): Promise<AsrEngine>;
  /** Gọi `fn` mỗi khi máy có mạng lại. Trả hàm hủy. */
  onOnline(fn: () => void): () => void;
}

/** Module wasm nhỏ nhất dùng lệnh SIMD128 (`i8x16.popcnt`): validate được ⇔ có WASM SIMD (Chrome 91+). */
export const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);
/** Module wasm nhỏ nhất dùng relaxed SIMD (`i8x16.relaxed_swizzle`). */
export const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253,
  128, 2, 11,
]);

/** Máy chạy được TinyASR không (chưa tải gì). */
export function isAsrSupported(deps: Pick<AsrDeps, 'hasPlatform' | 'validate'>): boolean {
  return deps.hasPlatform() && deps.validate(SIMD_PROBE);
}

/** Bản wasm hợp với máy: relaxed SIMD nếu có, không thì bản SIMD thường. */
export function pickWasm(deps: Pick<AsrDeps, 'validate'>): AsrFile {
  return deps.validate(RELAXED_SIMD_PROBE) ? ASR_FILES.wasmRelaxed : ASR_FILES.wasm;
}

export function isGzip(data: ArrayBuffer): boolean {
  const b = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  return b[0] === 0x1f && b[1] === 0x8b;
}

export class AsrIntegrityError extends Error {
  constructor(readonly url: string) {
    super(`SHA-256 sai: ${url}`);
    this.name = 'AsrIntegrityError';
  }
}

export function createAsr(deps: AsrDeps, retryMs: readonly number[] = ASR_RETRY_MS): Asr {
  let status: AsrStatus = isAsrSupported(deps) ? 'idle' : 'unsupported';
  let engine: AsrEngine | null = null;
  let loading: Promise<AsrStatus> | null = null;
  /** Số lần tự thử lại đã dùng kể từ lần nạp được gần nhất / lần có mạng lại. */
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const cancelRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };
  /** Đang `failed` ⇒ hẹn thử lại theo `retryMs`; hết lượt thì thôi (chờ có mạng lại / lượt nói kế tiếp). */
  const scheduleRetry = () => {
    if (status !== 'failed' || retryTimer !== null || retries >= retryMs.length) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void load();
    }, retryMs[retries++]);
  };
  const listeners = new Set<(s: AsrStatus) => void>();
  const set = (s: AsrStatus) => {
    if (s === status) return;
    status = s;
    for (const fn of listeners) fn(s);
  };

  const check = async (url: string, data: ArrayBuffer, sha256: string) => {
    if ((await deps.sha256(data)) === sha256) return;
    await deps.dropFile(url).catch(() => undefined);
    throw new AsrIntegrityError(url);
  };
  const verified = async (file: AsrFile): Promise<ArrayBuffer> => {
    const data = await deps.fetchFile(file.url);
    await check(file.url, data, file.sha256);
    return data;
  };
  /** File gzip ⇒ bản đã giải nén. Host đã tự giải nén (không còn dấu gzip 1f 8b) ⇒ kiểm SHA-256 bản giải nén. */
  const verifiedGzip = async (file: AsrGzipFile): Promise<ArrayBuffer> => {
    const data = await deps.fetchFile(file.url);
    if (!isGzip(data)) {
      await check(file.url, data, file.rawSha256);
      return data;
    }
    await check(file.url, data, file.sha256);
    return deps.gunzip(data);
  };

  const run = async (): Promise<AsrStatus> => {
    set('loading');
    try {
      const wasmFile = pickWasm(deps);
      await deps.pruneFiles([wasmFile.url, ASR_FILES.model.url, ASR_FILES.vad.url]).catch(() => undefined);
      const [wasm, model, vad] = await Promise.all([
        verified(wasmFile),
        verifiedGzip(ASR_FILES.model),
        verifiedGzip(ASR_FILES.vad),
      ]);
      engine = await deps.startEngine({ wasm, model, vad });
      retries = 0;
      set('ready');
    } catch (err) {
      console.warn('TinyASR: không nạp được', err);
      set('failed');
      scheduleRetry();
    }
    return status;
  };

  const load = (): Promise<AsrStatus> => {
    if (status === 'unsupported' || status === 'ready') return Promise.resolve(status);
    cancelRetry();
    loading ??= run().finally(() => {
      loading = null;
    });
    return loading;
  };

  if (status !== 'unsupported') {
    // Có mạng lại ⇒ đủ lượt tự thử lại như mới; đang hỏng thì thử ngay.
    deps.onOnline(() => {
      retries = 0;
      if (status === 'failed') void load();
    });
  }

  return {
    get status() {
      return status;
    },
    onStatus(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    async transcribe(pcm16k, context) {
      if (status !== 'ready' || !engine) throw new Error(`TinyASR chưa sẵn sàng (${status})`);
      try {
        return await engine.transcribe(pcm16k, context, ASR_LANG);
      } catch (err) {
        if (err instanceof AsrCrashedError) {
          engine = null;
          set('failed');
          scheduleRetry();
        }
        throw err;
      }
    },
  };
}

const CACHE = 'laodai-asr';

/** Bản thật trong trình duyệt / WebView. */
export const browserAsrDeps: AsrDeps = {
  hasPlatform: () =>
    typeof WebAssembly === 'object' &&
    typeof Worker === 'function' &&
    typeof DecompressionStream === 'function' &&
    typeof crypto === 'object' &&
    !!crypto.subtle,
  validate: (bytes) => WebAssembly.validate(bytes),
  async fetchFile(url) {
    const cache = typeof caches === 'object' ? await caches.open(CACHE) : null;
    const hit = await cache?.match(url);
    if (hit) return hit.arrayBuffer();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    await cache?.put(url, res.clone()).catch(() => undefined);
    return res.arrayBuffer();
  },
  async dropFile(url) {
    if (typeof caches === 'object') await (await caches.open(CACHE)).delete(url);
  },
  async pruneFiles(keep) {
    if (typeof caches !== 'object') return;
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) {
      if (!keep.includes(new URL(req.url).pathname)) await cache.delete(req);
    }
  },
  async sha256(data) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
  },
  gunzip: (data) => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
  startEngine: (input) => startWorkerEngine(input),
  onOnline(fn) {
    if (typeof window !== 'object') return () => undefined;
    window.addEventListener('online', fn);
    return () => window.removeEventListener('online', fn);
  },
};

/** Một TinyASR cho cả app (mô hình nặng, chỉ nạp một lần). */
let shared: Asr | null = null;
export function browserAsr(): Asr {
  shared ??= createAsr(browserAsrDeps);
  return shared;
}

/** Bản giả cho test: đặt `status`, `next` (chữ hoặc lỗi); `calls` lưu ngữ cảnh mỗi lần nhận dạng. */
export class FakeAsr implements Asr {
  status: AsrStatus = 'ready';
  /** `load()` ra trạng thái này (mặc định giữ nguyên). */
  loadsTo: AsrStatus | null = null;
  next: string | Error = 'hai xôi pate';
  /** Chờ promise này trước khi trả (thử quá giờ). */
  delay: Promise<void> | null = null;
  calls: { samples: number; context: string }[] = [];
  private listeners = new Set<(s: AsrStatus) => void>();

  setStatus(s: AsrStatus) {
    this.status = s;
    for (const fn of this.listeners) fn(s);
  }
  onStatus(fn: (s: AsrStatus) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  async load() {
    if (this.loadsTo) this.setStatus(this.loadsTo);
    return this.status;
  }
  async transcribe(pcm16k: Float32Array, context: string) {
    if (this.status !== 'ready') throw new Error(`TinyASR chưa sẵn sàng (${this.status})`);
    this.calls.push({ samples: pcm16k.length, context });
    if (this.delay) await this.delay;
    if (this.next instanceof Error) throw this.next;
    return this.next;
  }
}
