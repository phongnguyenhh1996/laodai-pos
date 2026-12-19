-- Tự đóng ca theo giờ của quầy (docs/plans/tu-dong-ca.md).
-- - `tablet_profiles.auto_close_at`: giờ cố định trong ngày (giờ quán, `private.tz()`); null = tắt.
-- - pg_cron mỗi phút: ca còn mở đã qua mốc tự đóng ⇒ server đóng, không có số đếm (`close_*` = null), `auto_closed = true`.
--   Mốc = lần đầu giờ tự đóng tới SAU lúc mở ca (mở 23:30, tự đóng 23:00 ⇒ đóng 23:00 hôm sau).
-- - Đối soát không đổi: số đếm null ⇒ `counted` / `used` / `diff` null (đã có từ 20261121000002_cans_counts).
-- - Tablet đọc được ca vừa đóng của chính mình qua `public.tablet_closed_shift` (chỉ giờ đóng + cờ tự đóng, không có số).

alter table public.tablet_profiles add column auto_close_at time;
alter table public.shifts add column auto_closed boolean not null default false;

-- Mốc tự đóng của một ca mở lúc p_opened với giờ tự đóng p_at.
create function private.auto_close_due(p_opened timestamptz, p_at time) returns timestamptz
language sql stable as $$
  select case when d <= p_opened then d + interval '1 day' else d end
  from (select (((p_opened at time zone private.tz())::date + p_at) at time zone private.tz()) d) x
$$;

-- Đóng một ca theo giờ tự đóng. Giống op_close_shift nhưng không có số đếm và người làm là `system`.
create function private.auto_close_shift(p_shift uuid, p_at timestamptz) returns void
language plpgsql as $$
declare
  s public.shifts;
  v_before jsonb;
begin
  select * into s from public.shifts where id = p_shift for update;
  if not found or s.status <> 'open' then return; end if;
  v_before := to_jsonb(s);
  update public.shifts set
    status = 'closed', closed_at = p_at, auto_closed = true,
    close_boxes_left = null, close_plates_left = null, close_cans_left = null, close_cash_counted = null
  where id = s.id;
  perform private.audit('shift_close', 'shift', s.id, v_before, (select to_jsonb(x) from public.shifts x where id = s.id),
                        p_at, 'system', s.id, s.tablet_profile_id, 'auto_close');
  perform private.notify('shift_close',
    private.shift_ctx(s.id) || jsonb_build_object('reconcile', private.reconcile_shift(s.id), 'adjusted', false, 'auto', true), p_at);
end $$;

-- Chạy mỗi phút. Trả về số ca đã đóng.
create function private.auto_close_tick(p_now timestamptz default now()) returns int
language plpgsql as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select s.id
      from public.shifts s
      join public.tablet_profiles tp on tp.id = s.tablet_profile_id
     where s.status = 'open'
       and tp.auto_close_at is not null
       and private.auto_close_due(s.opened_at, tp.auto_close_at) <= p_now
  loop
    perform private.auto_close_shift(r.id, p_now);
    n := n + 1;
  end loop;
  return n;
end $$;

select cron.schedule('laodai-auto-close-shifts', '* * * * *', $$select private.auto_close_tick()$$);

-- Tablet: ca của chính quầy mình vừa đóng (RLS không cho đọc ca đã đóng). Không trả số đếm / kỳ vọng (đếm mù).
create function public.tablet_closed_shift(p_shift uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'closed_at', s.closed_at, 'auto_closed', s.auto_closed)
    from public.shifts s
   where s.id = p_shift and s.status = 'closed'
     and s.tablet_profile_id = private.my_tablet_profile_id()
$$;

revoke all on function public.tablet_closed_shift(uuid) from public, anon;
grant execute on function public.tablet_closed_shift(uuid) to authenticated;
