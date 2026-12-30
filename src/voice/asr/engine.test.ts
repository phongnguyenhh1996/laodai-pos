import { describe, expect, it } from 'vitest';
import { AsrCrashedError, startWorkerEngine, type WorkerLike } from './engine';
import type { FromWorker, ToWorker } from './protocol';

class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: { msg: ToWorker; transfer: Transferable[] }[] = [];
  terminated = false;
  postMessage(msg: ToWorker, transfer: Transferable[]) {
    this.sent.push({ msg, transfer });
  }
  terminate() {
    this.terminated = true;
  }
  reply(m: FromWorker) {
    this.onmessage?.({ data: m } as MessageEvent<FromWorker>);
  }
}

const input = () => ({ wasm: new ArrayBuffer(1), model: new ArrayBuffer(2), vad: new ArrayBuffer(3) });

async function started() {
  const w = new FakeWorker();
  const p = startWorkerEngine(input(), () => w);
  w.reply({ type: 'ready' });
  return { w, engine: await p };
}

describe('startWorkerEngine', () => {
  it('chuyển hẳn các buffer sang Worker khi nạp', () => {
    const w = new FakeWorker();
    const i = input();
    void startWorkerEngine(i, () => w);
    expect(w.sent[0].msg.type).toBe('init');
    expect(w.sent[0].transfer).toEqual([i.wasm, i.model, i.vad]);
  });

  it('Worker báo lỗi lúc nạp ⇒ reject, tắt Worker', async () => {
    const w = new FakeWorker();
    const p = startWorkerEngine(input(), () => w);
    w.reply({ type: 'error', message: 'tinyasr_load: hỏng' });
    await expect(p).rejects.toThrow('tinyasr_load: hỏng');
    expect(w.terminated).toBe(true);
  });

  it('trả chữ đúng lượt theo id; lỗi của một lượt không ảnh hưởng lượt khác', async () => {
    const { w, engine } = await started();
    const a = engine.transcribe(new Float32Array(2), 'ctx', 'vi');
    const b = engine.transcribe(new Float32Array(2), 'ctx', 'vi');
    const [ma, mb] = w.sent.slice(1).map((s) => s.msg as Extract<ToWorker, { type: 'transcribe' }>);
    expect(ma).toMatchObject({ context: 'ctx', lang: 'vi' });
    w.reply({ type: 'error', id: mb.id, message: 'lỗi lẻ' });
    w.reply({ type: 'text', id: ma.id, text: 'hai xôi' });
    await expect(a).resolves.toBe('hai xôi');
    await expect(b).rejects.toThrow('lỗi lẻ');
  });

  it('Worker chết ⇒ lượt đang chờ và lượt sau đều AsrCrashedError', async () => {
    const { w, engine } = await started();
    const a = engine.transcribe(new Float32Array(2), '', 'vi');
    w.onerror?.({ message: 'out of memory' } as ErrorEvent);
    await expect(a).rejects.toBeInstanceOf(AsrCrashedError);
    await expect(engine.transcribe(new Float32Array(2), '', 'vi')).rejects.toBeInstanceOf(AsrCrashedError);
    expect(w.terminated).toBe(true);
  });
});
