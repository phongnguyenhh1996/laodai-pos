-- Ảnh món (ADR 0007, SPEC mục 4.10): file ở bucket công khai `product-images`, `products.image_path` giữ đường dẫn.
-- Đường dẫn bất biến, mới mỗi lần thay: products/<product_id>/<uuid>.webp. Đổi image_path là một lần sửa món bình thường
-- của chủ ⇒ trigger audit_settings / live_pulse có sẵn ghi nhật ký và báo tablet.

alter table public.products add column image_path text;

-- Chỉ nhận đường dẫn của đúng món này, đuôi .webp (null = chưa có ảnh).
alter table public.products add constraint products_image_path_format check (
  image_path is null
  or image_path ~ ('^products/' || id::text || '/[0-9a-f-]+\.webp$')
);

-- Bucket công khai: ai cũng đọc qua URL công khai (không cần policy select). File đã nén trên máy: WebP < 150 KB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 153600, array['image/webp'])
on conflict (id) do nothing;

-- Chỉ chủ ghi / xóa, chỉ trong thư mục products/ của bucket này.
-- Select cho chủ: API Storage cần đọc được object khi ghi đè / xóa (đọc công khai không đi qua policy này).
create policy product_images_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and private.is_owner());

create policy product_images_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = 'products' and private.is_owner());

create policy product_images_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and private.is_owner())
  with check (bucket_id = 'product-images' and (storage.foldername(name))[1] = 'products' and private.is_owner());

create policy product_images_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and private.is_owner());
