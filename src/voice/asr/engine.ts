/** Luồng chính ⇄ Worker TinyASR (`worker.ts`). */
import type { FromWorker, ToWorker } from './protocol';

export interface AsrEngineInput {
  wasm: ArrayBuffer;
  model: ArrayBuffer;
  vad: ArrayBuffer;
}

export interface AsrEngine {
  /** PCM 16 kHz mono ⇒ chữ. Lỗi `AsrCrashedError` nếu Worker chết (hết RAM...). */
  transcribe(pcm: Float32Array, context: string, lang: string): Promise<string>;
  dispose(): void;
}

/** Worker chết giữa chừng: phải nạp lại từ đầu. */
export class AsrCrashedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AsrCrashedError';
  }
}

/** Phần của `Worker` mà engine cần (test dùng bản giả). */
export interface WorkerLike {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(msg: ToWorker, transfer: Transferable[]): void;
  terminate(): void;
}

const browserWorker = (): WorkerLike =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'tinyasr' }) as unknown as WorkerLike;

/** Tạo Worker, nạp mô hình; xong khi Worker báo `ready`. Các buffer được chuyển hẳn sang Worker. */
export function startWorkerEngine(input: AsrEngineInput, makeWorker: () => WorkerLike = browserWorker): Promise<AsrEngine> {
  const w = makeWorker();
  let nextId = 1;
  let dead: string | null = null;
  const pending = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();

  return new Promise<AsrEngine>((resolveStart, rejectStart) => {
    let started = false;
    const die = (message: string) => {
      dead = message;
      w.terminate();
      for (const p of pending.values()) p.reject(new AsrCrashedError(message));
      pending.clear();
      if (!started) rejectStart(new Error(message));
    };
    w.onerror = (e) => die(`Worker TinyASR lỗi: ${e.message || 'không rõ'}`);
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') {
        started = true;
        resolveStart(engine);
      } else if (m.type === 'text') {
        pending.get(m.id)?.resolve(m.text);
        pending.delete(m.id);
      } else if (m.id === undefined) {
        die(m.message);
      } else {
        pending.get(m.id)?.reject(new Error(m.message));
        pending.delete(m.id);
      }
    };

    const engine: AsrEngine = {
      transcribe(pcm, context, lang) {
        if (dead) return Promise.reject(new AsrCrashedError(dead));
        const id = nextId++;
        return new Promise<string>((resolve, reject) => {
          pending.set(id, { resolve, reject });
          // Không chuyển (transfer) pcm: postMessage tự chép, bên gọi vẫn dùng được.
          w.postMessage({ type: 'transcribe', id, pcm, context, lang }, []);
        });
      },
      dispose() {
        die('Đã tắt TinyASR');
      },
    };

    w.postMessage({ type: 'init', ...input }, [input.wasm, input.model, input.vad]);
  });
}
