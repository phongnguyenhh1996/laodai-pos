/** Tin nhắn giữa `engine.ts` (luồng chính) và `worker.ts`. */

export type ToWorker =
  /** Nạp wasm + mô hình (đã giải nén, đã kiểm SHA-256). Trả `ready` hoặc `error` không có `id`. */
  | { type: 'init'; wasm: ArrayBuffer; model: ArrayBuffer; vad: ArrayBuffer }
  | { type: 'transcribe'; id: number; pcm: Float32Array; context: string; lang: string };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'text'; id: number; text: string }
  | { type: 'error'; id?: number; message: string };
