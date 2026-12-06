import { describe, expect, it } from 'vitest';
import { PRODUCT_IMAGE_BUCKET, productImagePath, productImageType, productImageUrl } from './productImage';

describe('ảnh món', () => {
  it('đường dẫn file: products/<id>/<uuid>.webp', () => {
    expect(productImagePath('p-1', 'abc-123')).toBe('products/p-1/abc-123.webp');
    expect(productImagePath('p-1', 'abc-123', 'image/webp')).toBe('products/p-1/abc-123.webp');
  });

  it('JPEG (máy không nén được WebP, vd. iPhone) ⇒ đuôi .jpg', () => {
    expect(productImagePath('p-1', 'abc-123', 'image/jpeg')).toBe('products/p-1/abc-123.jpg');
  });

  it('chỉ nhận WebP / JPEG, loại khác ⇒ null', () => {
    expect(productImageType('image/webp')).toBe('image/webp');
    expect(productImageType('image/jpeg')).toBe('image/jpeg');
    expect(productImageType('image/png')).toBeNull();
    expect(productImageType('')).toBeNull();
  });

  it('URL công khai ghép từ URL dự án, bỏ dấu / thừa', () => {
    const path = productImagePath('aaaaaaaa-0000-4000-8000-000000000501', '0f1e2d3c-4b5a-4968-8776-655443322110');
    expect(productImageUrl(path, 'http://127.0.0.1:54321')).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/products/aaaaaaaa-0000-4000-8000-000000000501/0f1e2d3c-4b5a-4968-8776-655443322110.webp`,
    );
    expect(productImageUrl('products/p/x.webp', 'https://abc.supabase.co/')).toBe('https://abc.supabase.co/storage/v1/object/public/product-images/products/p/x.webp');
  });

  it('chưa có ảnh ⇒ null', () => {
    expect(productImageUrl(null, 'http://x')).toBeNull();
    expect(productImageUrl(undefined, 'http://x')).toBeNull();
    expect(productImageUrl('', 'http://x')).toBeNull();
  });

  it('mã hóa từng đoạn đường dẫn, giữ dấu /', () => {
    expect(productImageUrl('products/a b/c.webp', 'http://x')).toBe('http://x/storage/v1/object/public/product-images/products/a%20b/c.webp');
  });
});
