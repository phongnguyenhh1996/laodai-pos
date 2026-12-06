-- Tag món (docs/plans/tag-mon.md): badge tự đặt trên thẻ món / combo của thực đơn, thay cho tên điểm bán.
-- Chủ tạo tag ngay trong form món / combo; tag được lưu lại để món khác chọn. Mỗi món / combo tối đa 1 tag.
-- Như mọi bảng cài đặt: chủ ghi, tablet đọc, không xóa cứng (ẩn tag = active=false), có nhật ký + live_pulse.

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 16 and name = btrim(name)),
  text_color text not null check (text_color ~ '^#[0-9a-f]{6}$'),
  bg_color text not null check (bg_color ~ '^#[0-9a-f]{6}$'),
  active boolean not null default true
);

-- Tên không trùng, không phân biệt hoa thường (gõ lại đúng tên ⇒ dùng lại tag cũ).
create unique index tags_name_unique on public.tags (lower(name));

alter table public.products add column tag_id uuid references public.tags (id);
alter table public.combos add column tag_id uuid references public.tags (id);

-- ---------------------------------------------------------------- quyền (giống bảng cài đặt khác, xem 20261117000002_rls.sql)

alter table public.tags enable row level security;
alter table public.tags force row level security;
revoke all on public.tags from anon, authenticated;
grant select, insert, update on public.tags to authenticated;

create policy catalog_read on public.tags for select to authenticated using (private.is_owner() or private.is_tablet());
create policy owner_insert on public.tags for insert to authenticated with check (private.is_owner());
create policy owner_update on public.tags for update to authenticated using (private.is_owner()) with check (private.is_owner());

create trigger forbid_delete before delete on public.tags for each row execute function private.forbid_delete();
create trigger audit_settings after insert or update on public.tags for each row execute function private.audit_settings();
create trigger live_pulse after insert or update on public.tags for each statement execute function private.pulse_catalog();
