-- Bàn theo quầy (docs/plans/cot-don-ban.md ticket 2, ADR 0010).
-- Mỗi quầy có danh sách bàn riêng (tên, thứ tự, active); các máy dùng chung quầy thấy cùng một lưới bàn.
-- Đơn KHÔNG trỏ khóa ngoại tới bàn: đơn lưu tên bàn vào `orders.table_no` như cũ. `sync_push` không đổi.
-- Mọi quầy luôn có ít nhất 1 bàn đang dùng: migration tạo 12 bàn "1"–"12" cho quầy đang có, quầy mới tự có 12 bàn,
-- ẩn bàn cuối cùng bị chặn. Như mọi bảng cài đặt: chủ ghi, tablet đọc (chỉ bàn của quầy mình), không xóa cứng,
-- có nhật ký + live_pulse.
-- Deploy: migration trước, frontend sau (frontend cũ không đọc `tables`).

create table public.tables (
  id uuid primary key default gen_random_uuid(),
  tablet_profile_id uuid not null references public.tablet_profiles (id),
  -- ≤ 10 ký tự như `orders.table_no` (sync_push cắt 10 ký tự).
  name text not null check (char_length(btrim(name)) between 1 and 10 and name = btrim(name)),
  sort int not null default 0,
  active boolean not null default true
);

-- Tên không trùng trong một quầy, chỉ xét bàn đang dùng (bàn đã ẩn không giữ tên).
create unique index tables_profile_name_unique on public.tables (tablet_profile_id, lower(name)) where active;
create index tables_profile on public.tables (tablet_profile_id);

-- 12 bàn cho quầy đang có. Trước khi gắn trigger nhật ký: đây là dựng dữ liệu, không phải thao tác của chủ.
insert into public.tables (tablet_profile_id, name, sort)
select t.id, n::text, n from public.tablet_profiles t cross join generate_series(1, 12) n;

-- ---------------------------------------------------------------- quyền (như bảng cài đặt khác, xem 20261117000002_rls.sql)

alter table public.tables enable row level security;
alter table public.tables force row level security;
revoke all on public.tables from anon, authenticated;
grant select, insert, update on public.tables to authenticated;

create policy catalog_read on public.tables for select to authenticated
  using (private.is_owner() or tablet_profile_id = private.my_tablet_profile_id());
create policy owner_insert on public.tables for insert to authenticated with check (private.is_owner());
create policy owner_update on public.tables for update to authenticated using (private.is_owner()) with check (private.is_owner());

-- ---------------------------------------------------------------- quầy luôn có bàn

-- Không chuyển bàn sang quầy khác; không ẩn bàn đang dùng cuối cùng của quầy.
-- Khóa dòng quầy để hai lần ẩn cùng lúc không cùng lọt qua.
create function private.check_table() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tablet_profile_id <> old.tablet_profile_id then
    raise exception 'Không chuyển bàn sang quầy khác' using errcode = '42501';
  end if;
  if old.active and not new.active then
    perform 1 from public.tablet_profiles where id = old.tablet_profile_id for update;
    if not exists (select 1 from public.tables
                    where tablet_profile_id = old.tablet_profile_id and active and id <> old.id) then
      raise exception 'Quầy cần ít nhất 1 bàn' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

create trigger check_table before update on public.tables for each row execute function private.check_table();

-- Quầy mới tạo tự có 12 bàn "1"–"12" (ghi nhật ký như chủ thêm bàn).
create function private.seed_tables() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.tables (tablet_profile_id, name, sort)
  select new.id, n::text, n from generate_series(1, 12) n;
  return null;
end $$;

create trigger seed_tables after insert on public.tablet_profiles for each row execute function private.seed_tables();

-- ---------------------------------------------------------------- nhật ký + nhịp realtime

create trigger forbid_delete before delete on public.tables for each row execute function private.forbid_delete();
create trigger audit_settings after insert or update on public.tables for each row execute function private.audit_settings();
create trigger live_pulse after insert or update on public.tables for each statement execute function private.pulse_catalog();
