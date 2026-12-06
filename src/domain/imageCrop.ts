/**
 * Cắt khung + nén ảnh món trên máy (ADR 0007, SPEC mục 4.10). Hàm thuần, không đụng canvas / DOM:
 * UI tính khung bằng `coverCrop` / `panFraction`, rồi đưa hàm nén (canvas.toBlob) vào `compressToLimit`.
 */

/** Khung 4:3 như thẻ món (ảnh phủ cả thẻ, Figma TMB). */
export const IMAGE_ASPECT = 4 / 3;
/** Kích thước file ảnh món sau khi nén. */
export const IMAGE_OUTPUT = { width: 640, height: 480 } as const;
/** File nén phải nhỏ hơn mức này (bucket chặn ở 150 KiB). */
export const IMAGE_MAX_BYTES = 150_000;
/** Ảnh chọn từ máy tối đa 15 MB. */
export const IMAGE_MAX_INPUT_BYTES = 15 * 1024 * 1024;
/** Chất lượng WebP / JPEG thử lần lượt đến khi file đủ nhỏ. */
export const IMAGE_QUALITIES = [0.82, 0.72, 0.6, 0.48, 0.36, 0.25] as const;

export class ImageError extends Error {}

export const IMAGE_UNREADABLE = 'Ảnh quá lớn (tối đa 15 MB) hoặc máy không đọc được. Chọn ảnh khác.';

/** Kiểm file chọn từ máy trước khi đọc: quá 15 MB hoặc không phải ảnh ⇒ câu báo lỗi, ổn ⇒ null. */
export function checkImageInput(file: { size: number; type: string }): string | null {
  if (file.size > IMAGE_MAX_INPUT_BYTES) return IMAGE_UNREADABLE;
  // Một số máy Android không gửi type cho ảnh từ thư viện: để trình duyệt thử đọc.
  if (file.type && !file.type.startsWith('image/')) return IMAGE_UNREADABLE;
  return null;
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Vùng ảnh gốc nằm trong khung `aspect` (rộng / cao) khi ảnh phủ kín khung: lấy hình chữ nhật lớn nhất đúng tỉ lệ,
 * `fx` / `fy` (0..1) là vị trí theo chiều còn dư (0.5 = giữa).
 */
export function coverCrop(width: number, height: number, fx = 0.5, fy = 0.5, aspect = IMAGE_ASPECT): CropRect {
  if (!(width > 0 && height > 0)) throw new ImageError(IMAGE_UNREADABLE);
  const wide = width / height > aspect;
  const sw = wide ? height * aspect : width;
  const sh = wide ? height : width / aspect;
  return { sx: clamp01(fx) * (width - sw), sy: clamp01(fy) * (height - sh), sw, sh };
}

/**
 * Ảnh hiển thị phủ khung rộng 1 đơn vị (cao 1/aspect): kích thước ảnh theo đơn vị bề ngang khung.
 * Dùng để đặt ảnh trong khung bằng phần trăm và đổi khoảng kéo (px) ra vị trí.
 */
export function coverSize(width: number, height: number, aspect = IMAGE_ASPECT): { w: number; h: number } {
  const s = Math.max(1 / width, 1 / aspect / height);
  return { w: width * s, h: height * s };
}

/**
 * Kéo ảnh `deltaPx` (dương = sang phải / xuống) khi phần ảnh thừa ra ngoài khung là `overflowPx`:
 * kéo ảnh sang phải thì khung nhìn lùi về trái. Không thừa ⇒ giữ nguyên.
 */
export function panFraction(f: number, deltaPx: number, overflowPx: number): number {
  if (overflowPx <= 0) return clamp01(f);
  return clamp01(f - deltaPx / overflowPx);
}

/**
 * Nén lần lượt theo `qualities` đến khi file nhỏ hơn `maxBytes`. Không lần nào đủ nhỏ ⇒ ImageError.
 * `encode` trả file ảnh ở chất lượng q (vd. canvas.toBlob WebP / JPEG).
 */
export async function compressToLimit<T extends { size: number }>(
  encode: (quality: number) => Promise<T>,
  maxBytes = IMAGE_MAX_BYTES,
  qualities: readonly number[] = IMAGE_QUALITIES,
): Promise<T> {
  for (const q of qualities) {
    const out = await encode(q);
    if (out.size < maxBytes) return out;
  }
  throw new ImageError('Ảnh vẫn quá nặng sau khi nén. Chọn ảnh khác.');
}
