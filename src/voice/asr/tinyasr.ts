/**
 * Lớp mỏng gọi TinyASR bản WebAssembly đơn luồng (C API: `include/tinyasr.h` của dkaraush/tinyasr, ghim ở `files.ts`).
 * Chạy trong Worker (`worker.ts`); không đụng DOM nên test được trong Node.
 */

interface TinyAsrExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_free(m: number): void;
  tinyasr_file_new(m: number, lang: number, beam: number, err: number, errLen: number): number;
  tinyasr_file_set_context(f: number, title: number, description: number, caption: number, score: number): void;
  tinyasr_file_push(f: number, pcm: number, n: number): void;
  tinyasr_file_finish(f: number): void;
  tinyasr_file_next(f: number): number;
  tinyasr_file_free(f: number): void;
}

export interface TinyAsrInput {
  /** `tinyasr.wasm` hoặc `tinyasr-relaxed.wasm`. */
  wasm: BufferSource;
  /** `vi.tzf` đã giải nén. */
  model: Uint8Array;
  /** `silero_vad.onnx` đã giải nén. */
  vad: Uint8Array;
}

export interface TinyAsrEngine {
  /** PCM mono float32 16 kHz ⇒ chữ (rỗng nếu không nghe được gì). `context`: câu mẫu có tên món, ưu tiên các từ trong đó. */
  transcribe(pcm: Float32Array, context: string, lang: string): string;
  free(): void;
}

/** Một từ của `tinyasr_file_next`: `join` = dính liền từ trước (không chèn dấu cách). */
export interface AsrWord {
  text: string;
  join?: boolean;
}

/** Ghép các từ thành câu: dấu cách giữa các từ, trừ từ `join`; xuống dòng (tinypar) thành dấu cách. */
export function wordsToText(words: readonly AsrWord[]): string {
  let out = '';
  for (const w of words) {
    const t = w.text === '\n' || w.text === '\n\n' ? ' ' : w.text;
    out += out && !w.join ? ` ${t}` : t;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Beam 1 (tham lam): như demo của tác giả, beam 4 chậm hơn ~20% trên wasm. */
const BEAM = 1;
/** Đẩy âm thanh từng 5 giây (như demo). */
const CHUNK = 80_000;
const ERR_LEN = 512;

export async function openTinyAsr(input: TinyAsrInput): Promise<TinyAsrEngine> {
  const now = () => performance.now() / 1000;
  const { instance } = await WebAssembly.instantiate(input.wasm, { env: { now } });
  const x = instance.exports as unknown as TinyAsrExports;
  const bytes = () => new Uint8Array(x.memory.buffer);

  const put = (b: Uint8Array): [number, number] => {
    const p = x.tinyasr_alloc(b.length);
    bytes().set(b, p);
    return [p, b.length];
  };
  const cstr = (s: string) => put(new TextEncoder().encode(`${s}\0`));
  const free = ([p, n]: [number, number]) => x.tinyasr_dealloc(p, n);
  const str = (p: number) => {
    if (!p) return '';
    const m = bytes();
    let end = p;
    while (m[end] !== 0) end++;
    return new TextDecoder().decode(m.subarray(p, end));
  };
  const withErr = <T>(f: (err: number) => T): [T, string] => {
    const err = x.tinyasr_alloc(ERR_LEN);
    bytes()[err] = 0;
    try {
      const r = f(err);
      return [r, str(err)];
    } finally {
      x.tinyasr_dealloc(err, ERR_LEN);
    }
  };

  const a = put(input.model);
  const v = put(input.vad);
  const [models, loadErr] = withErr((err) => x.tinyasr_load(a[0], a[1], v[0], v[1], err, ERR_LEN));
  free(a);
  free(v);
  if (!models) throw new Error(`tinyasr_load: ${loadErr || 'lỗi không rõ'}`);

  return {
    transcribe(pcm, context, lang) {
      const l = cstr(lang);
      const [f, newErr] = withErr((err) => x.tinyasr_file_new(models, l[0], BEAM, err, ERR_LEN));
      free(l);
      if (!f) throw new Error(`tinyasr_file_new: ${newErr || 'lỗi không rõ'}`);
      const words: AsrWord[] = [];
      const drain = () => {
        for (let r = x.tinyasr_file_next(f); r; r = x.tinyasr_file_next(f)) {
          words.push(...(JSON.parse(str(r)) as AsrWord[]));
        }
      };
      try {
        if (context.trim()) {
          const c = cstr(context);
          x.tinyasr_file_set_context(f, c[0], 0, 0, 0);
          free(c);
        }
        for (let off = 0; off < pcm.length; off += CHUNK) {
          const ch = pcm.subarray(off, Math.min(off + CHUNK, pcm.length));
          const p = x.tinyasr_alloc(ch.length * 4);
          new Float32Array(x.memory.buffer, p, ch.length).set(ch);
          x.tinyasr_file_push(f, p, ch.length);
          x.tinyasr_dealloc(p, ch.length * 4);
          drain();
        }
        x.tinyasr_file_finish(f);
        drain();
      } finally {
        x.tinyasr_file_free(f);
      }
      return wordsToText(words);
    },
    free() {
      x.tinyasr_free(models);
    },
  };
}
