/** TinyASR thật (wasm + mô hình trong public/asr/, ADR 0013): file đúng bản ghim và lớp gọi wasm chạy được. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ASR_FILES } from '../../src/voice/asr/files';
import { openTinyAsr } from '../../src/voice/asr/tinyasr';

const publicFile = (url: string) => readFileSync(new URL(`../../public${url}`, import.meta.url));

describe('file trong public/asr/', () => {
  it('khớp SHA-256 ghim trong files.ts', () => {
    for (const f of Object.values(ASR_FILES)) {
      expect(createHash('sha256').update(publicFile(f.url)).digest('hex'), f.url).toBe(f.sha256);
    }
    for (const f of [ASR_FILES.model, ASR_FILES.vad]) {
      expect(createHash('sha256').update(gunzipSync(publicFile(f.url))).digest('hex'), f.url).toBe(f.rawSha256);
    }
  });
});

describe('openTinyAsr (wasm + mô hình thật)', () => {
  it('nạp được; im lặng ⇒ chữ rỗng; ngôn ngữ khác ⇒ ném', async () => {
    const engine = await openTinyAsr({
      wasm: publicFile(ASR_FILES.wasm.url),
      model: gunzipSync(publicFile(ASR_FILES.model.url)),
      vad: gunzipSync(publicFile(ASR_FILES.vad.url)),
    });
    expect(engine.transcribe(new Float32Array(16_000), 'Bàn số 5, 2 xôi pate.', 'vi')).toBe('');
    expect(() => engine.transcribe(new Float32Array(16_000), '', 'en')).toThrow(/tinyasr_file_new/);
    engine.free();
  }, 30_000);
});
