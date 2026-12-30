/**
 * Web Worker chạy TinyASR (ADR 0013) để màn hình không đứng lúc nhận dạng. Giao thức: `protocol.ts`.
 * Nạp từ `engine.ts` (`new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`).
 */
import type { ToWorker, FromWorker } from './protocol';
import { openTinyAsr, type TinyAsrEngine } from './tinyasr';

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(msg: FromWorker): void;
}
const scope = self as unknown as WorkerScope;

let engine: TinyAsrEngine | null = null;

scope.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      engine = await openTinyAsr({ wasm: m.wasm, model: new Uint8Array(m.model), vad: new Uint8Array(m.vad) });
      scope.postMessage({ type: 'ready' });
    } catch (err) {
      scope.postMessage({ type: 'error', message: String(err) });
    }
    return;
  }
  try {
    if (!engine) throw new Error('TinyASR chưa nạp');
    scope.postMessage({ type: 'text', id: m.id, text: engine.transcribe(m.pcm, m.context, m.lang) });
  } catch (err) {
    scope.postMessage({ type: 'error', id: m.id, message: String(err) });
  }
};
