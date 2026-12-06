// Đọc ảnh chọn từ máy và cắt + nén bằng canvas (phần đụng trình duyệt; tính toán ở src/domain/imageCrop.ts).
import { IMAGE_OUTPUT, IMAGE_UNREADABLE, ImageError, compressToLimit, coverCrop } from '@/domain/imageCrop';

export interface LoadedImage {
  img: HTMLImageElement;
  /** Object URL của file gốc: gọi `release` khi không dùng nữa. */
  url: string;
  width: number;
  height: number;
  release(): void;
}

/** Đọc file ảnh (trình duyệt tự xoay theo EXIF). Không đọc được ⇒ ImageError. */
export async function loadImage(file: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new ImageError(IMAGE_UNREADABLE);
  }
  if (!img.naturalWidth || !img.naturalHeight) {
    URL.revokeObjectURL(url);
    throw new ImageError(IMAGE_UNREADABLE);
  }
  return { img, url, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
}

/**
 * Cắt khung 2:1 tại vị trí (fx, fy), thu về 640×320 và nén < 150 KB: WebP, hoặc JPEG khi trình duyệt không nén được
 * WebP (Safari / mọi trình duyệt trên iPhone: toBlob WebP trả PNG). Bucket nhận cả hai.
 */
export async function renderCrop(image: LoadedImage, fx: number, fy: number): Promise<Blob> {
  const { sx, sy, sw, sh } = coverCrop(image.width, image.height, fx, fy);
  const canvas = document.createElement('canvas');
  canvas.width = IMAGE_OUTPUT.width;
  canvas.height = IMAGE_OUTPUT.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageError('Máy không xử lý được ảnh. Thử lại.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const toBlob = (type: string, q: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, q));
  let webp = true;
  return compressToLimit(async (q) => {
    if (webp) {
      const b = await toBlob('image/webp', q);
      if (b?.type === 'image/webp') return b;
      webp = false;
    }
    const b = await toBlob('image/jpeg', q);
    if (b?.type === 'image/jpeg') return b;
    throw new ImageError('Máy không nén được ảnh. Thử lại.');
  });
}
