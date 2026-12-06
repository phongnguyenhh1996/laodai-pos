/**
 * URL ảnh đã tải xong trong phiên này. Thẻ món dựng lại (đổi đơn, đổi khung thẻ) thì ảnh đã có hiện ngay,
 * không qua ô icon rồi mờ dần lần nữa.
 */
const loaded = new Set<string>();

export const isImageLoaded = (src: string | null | undefined): boolean => !!src && loaded.has(src);

export function markImageLoaded(src: string): void {
  loaded.add(src);
}

/** Quên hết (test: mỗi test bắt đầu như lần mở app đầu tiên). */
export function forgetLoadedImages(): void {
  loaded.clear();
}
