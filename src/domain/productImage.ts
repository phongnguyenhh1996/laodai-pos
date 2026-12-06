/**
 * Ảnh món (ADR 0007, SPEC mục 4.10): file ở bucket công khai `product-images` của Supabase Storage,
 * `products.image_path` giữ đường dẫn bất biến `products/<product_id>/<uuid>.webp|.jpg` (mới mỗi lần thay).
 */
export const PRODUCT_IMAGE_BUCKET = 'product-images';

/** Loại file bucket nhận: WebP, hoặc JPEG khi trình duyệt không nén được WebP (Safari / iPhone). */
export type ProductImageType = 'image/webp' | 'image/jpeg';

/** Đường dẫn file mới cho món `productId` (khớp check `products_image_path_format` trong DB). */
export function productImagePath(productId: string, fileId: string, type: ProductImageType = 'image/webp'): string {
  return `products/${productId}/${fileId}.${type === 'image/jpeg' ? 'jpg' : 'webp'}`;
}

/** Loại file của blob đã nén; loại khác bucket không nhận ⇒ null. */
export function productImageType(mime: string): ProductImageType | null {
  return mime === 'image/webp' || mime === 'image/jpeg' ? mime : null;
}

/**
 * URL công khai của ảnh món, ghép từ URL dự án Supabase (`VITE_SUPABASE_URL`). Không có ảnh ⇒ null.
 * URL bất biến theo đường dẫn nên trình duyệt cache-first được.
 */
export function productImageUrl(path: string | null | undefined, supabaseUrl: string): string | null {
  if (!path) return null;
  const base = supabaseUrl.replace(/\/+$/, '');
  const file = path.split('/').map(encodeURIComponent).join('/');
  return `${base}/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/${file}`;
}
