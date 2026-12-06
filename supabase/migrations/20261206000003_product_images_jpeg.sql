-- Ảnh món nhận thêm JPEG (ADR 0007, sửa 2026-12-06): Safari / mọi trình duyệt trên iPhone không nén được WebP bằng canvas
-- (toBlob trả PNG), nên máy nào không nén được WebP thì nén JPEG. Vẫn 640×320, < 150 KB.

update storage.buckets
   set allowed_mime_types = array['image/webp', 'image/jpeg']
 where id = 'product-images';

-- Đường dẫn: products/<id của chính món>/<uuid>.webp hoặc .jpg.
alter table public.products drop constraint products_image_path_format;
alter table public.products add constraint products_image_path_format check (
  image_path is null
  or image_path ~ ('^products/' || id::text || '/[0-9a-f-]+\.(webp|jpg)$')
);
