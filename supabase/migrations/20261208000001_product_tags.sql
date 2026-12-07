-- Thực đơn dạng dòng (docs/plans/menu-dang-dong.md, ticket 2): một món gắn nhiều tag, tag thành nhóm lọc ở màn bán.
-- Bảng nối `product_tags` thay cho `products.tag_id` (cột cũ giữ nguyên, chỉ thôi đọc: frontend cũ vẫn chạy được).
-- Như `tags`: chủ ghi, tablet đọc, có nhật ký + live_pulse. Bảng nối nên "bỏ tag" = xóa dòng (giống bỏ một id khỏi
-- `point_ids`), mỗi lần thêm / bỏ đều vào `audit_log` với trước / sau.

create table public.product_tags (
  product_id uuid not null references public.products (id),
  tag_id uuid not null references public.tags (id),
  primary key (product_id, tag_id)
);
create index product_tags_tag_id on public.product_tags (tag_id);

-- Chép tag cũ (mỗi món tối đa 1). Trước khi gắn trigger nhật ký: đây là di chuyển dữ liệu, không phải thao tác của chủ.
insert into public.product_tags (product_id, tag_id)
select id, tag_id from public.products where tag_id is not null;

-- ---------------------------------------------------------------- quyền (như `tags`, xem 20261206000005_tags.sql)

alter table public.product_tags enable row level security;
alter table public.product_tags force row level security;
revoke all on public.product_tags from anon, authenticated;
grant select, insert, delete on public.product_tags to authenticated;

create policy catalog_read on public.product_tags for select to authenticated using (private.is_owner() or private.is_tablet());
create policy owner_insert on public.product_tags for insert to authenticated with check (private.is_owner());
create policy owner_delete on public.product_tags for delete to authenticated using (private.is_owner());

-- ---------------------------------------------------------------- nhật ký + nhịp realtime

-- `audit_settings` lấy `id` của dòng; bảng nối không có `id` ⇒ ghi theo món (entity_id = product_id).
create function private.audit_product_tags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_kind, action, entity, entity_id, before, after)
  values (
    'owner',
    case tg_op when 'INSERT' then 'settings_create' else 'settings_delete' end,
    'product_tags',
    case tg_op when 'INSERT' then new.product_id else old.product_id end,
    case when tg_op = 'DELETE' then to_jsonb(old) end,
    case when tg_op = 'INSERT' then to_jsonb(new) end
  );
  return null;
end $$;

create trigger audit_settings after insert or delete on public.product_tags
  for each row execute function private.audit_product_tags();
create trigger live_pulse after insert or delete on public.product_tags
  for each statement execute function private.pulse_catalog();
