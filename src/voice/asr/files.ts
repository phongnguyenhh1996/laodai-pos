/**
 * Nhận giọng trên máy (ADR 0013): file TinyASR tự host ở `public/asr/`, ghim đúng commit của
 * [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr) và kiểm SHA-256 trước khi dùng.
 * Cập nhật: README, mục "Gọi món bằng giọng nói". Đổi tên file mỗi lần đổi bản (Vercel cache immutable).
 */

/** Tắt ⇒ mọi máy gửi file ghi âm lên `voice-order` (Groq) như trước ADR 0013. */
export const ASR_ON_DEVICE = true;
/** Tắt ⇒ máy không nhận giọng được thì báo lỗi, không gửi file ghi âm lên Groq. */
export const ASR_FALLBACK = true;
/** Nhận dạng trên máy lâu hơn mức này ⇒ bỏ, gửi file ghi âm (Groq). */
export const ASR_TIMEOUT_MS = 5000;
/**
 * Tải / nạp hỏng (mạng đứt giữa chừng khi tải mô hình 37 MB, Worker chết) ⇒ tự thử lại sau lần lượt các khoảng này.
 * Hết lượt thì chờ có mạng lại hoặc lượt nói kế tiếp.
 */
export const ASR_RETRY_MS: readonly number[] = [5_000, 20_000, 60_000];

/** Commit của dkaraush/tinyasr mà mọi file dưới đây lấy ra (wasm ở `web/`, mô hình ở `models/`). */
export const TINYASR_COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
/** Ngôn ngữ nhận dạng: gói `vi` chỉ có một. */
export const ASR_LANG = 'vi';

export interface AsrFile {
  url: string;
  /** SHA-256 của file như nằm trong `public/asr/`. */
  sha256: string;
}

/** File gzip: host có thể tự giải nén khi gửi (`Content-Encoding: gzip`, như dev server của Vite) ⇒ ghim cả SHA-256 bản đã giải nén. */
export interface AsrGzipFile extends AsrFile {
  rawSha256: string;
}

export const ASR_FILES = {
  /** Bản SIMD thường (Chrome 91+). */
  wasm: {
    url: '/asr/tinyasr-c2e03f2.wasm',
    sha256: 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
  },
  /** Bản relaxed SIMD (nhanh hơn, cùng kết quả): dùng khi trình duyệt có. */
  wasmRelaxed: {
    url: '/asr/tinyasr-relaxed-c2e03f2.wasm',
    sha256: '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
  },
  /** Mô hình tiếng Việt (gzip). */
  model: {
    url: '/asr/vi-c2e03f2.tzf.gz',
    sha256: '3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb',
    rawSha256: '6c4f2ad58ad6444bae8c636c98d0ed6ef8305f266bac5769d948dcb366ade31f',
  },
  /** Silero VAD (gzip): `tinyasr_load` bắt buộc có. */
  vad: {
    url: '/asr/silero_vad-c2e03f2.onnx.gz',
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    rawSha256: 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31',
  },
} as const satisfies { wasm: AsrFile; wasmRelaxed: AsrFile; model: AsrGzipFile; vad: AsrGzipFile };
