-- Một khái niệm Quầy, bỏ Điểm bán (ADR 0009, docs/plans/don-gian-hoa-quay.md ticket 2).
-- Quầy (`tablet_profiles`) trỏ thẳng 1 menu + loại đơn mặc định. Bỏ bảng `points`, cột `point_ids`,
-- `orders.point_id`, `sold_out.point_id`. Quầy của đơn = `orders.tablet_profile_id`; hết món theo quầy.
-- Xóa cứng dữ liệu xôi chưa từng bán (quầy "Chi nhánh Xôi", menu Xôi + Nước); dừng nếu còn bản ghi bán hàng trỏ tới.
-- Deploy: sao lưu bằng tay → migration này → frontend (cùng lúc, ngoài giờ bán).

-- ---------------------------------------------------------------- quầy: menu + loại đơn mặc định

alter table public.tablet_profiles
  add column menu_id uuid references public.menus (id),
  add column default_dine_type text not null default 'takeaway' check (default_dine_type in ('dinein', 'takeaway'));

-- Điền từ điểm bán đầu tiên của quầy (code cũ cũng chỉ bán điểm bán đầu tiên).
update public.tablet_profiles t
   set menu_id = p.menu_id, default_dine_type = p.default_dine_type
  from public.points p
 where p.id = t.point_ids[1];

-- ---------------------------------------------------------------- hết món: khóa theo quầy

-- `tablet_profile_id` trước đây là "quầy nào bấm"; dòng cũ thiếu thì lấy quầy có điểm bán đó.
update public.sold_out s
   set tablet_profile_id = (select t.id from public.tablet_profiles t where s.point_id = any (t.point_ids) order by t.name limit 1)
 where s.tablet_profile_id is null;
delete from public.sold_out where tablet_profile_id is null;

alter table public.sold_out drop constraint sold_out_pkey;
alter table public.sold_out drop column point_id;
alter table public.sold_out alter column tablet_profile_id set not null;
alter table public.sold_out add primary key (tablet_profile_id, item_kind, item_id, day);

-- ---------------------------------------------------------------- bỏ điểm bán

alter table public.orders drop column point_id;

drop trigger check_tablet_profile on public.tablet_profiles;
drop function private.check_tablet_profile();
alter table public.tablet_profiles drop column point_ids;

drop table public.points;

-- ---------------------------------------------------------------- xóa dữ liệu xôi (chưa từng có đơn)

-- ID cố định của dữ liệu trên production (trùng ID seed: production được dựng từ seed).
-- Local: migration chạy trước seed nên đoạn này không xóa gì.
do $$
declare
  v_profiles uuid[] := array['aaaaaaaa-0000-4000-8000-000000000302']::uuid[];           -- quầy "Chi nhánh Xôi"
  v_menus uuid[] := array['aaaaaaaa-0000-4000-8000-000000000101',                       -- menu Xôi
                          '1f4d0533-bf2a-4ab3-9df2-9dac4b3d52ae']::uuid[];             -- menu Nước
  v_products uuid[];
  v_toppings uuid[];
  v_users uuid[];
  t text;
begin
  v_products := array(select id from public.products where menu_id = any (v_menus));
  v_toppings := array(select id from public.toppings where menu_id = any (v_menus));
  v_users := array(select auth_user_id from public.tablet_profiles where id = any (v_profiles) and auth_user_id is not null);

  -- Dừng nếu còn dữ liệu bán hàng trỏ tới.
  if exists (select 1 from public.orders where tablet_profile_id = any (v_profiles))
     or exists (select 1 from public.shifts where tablet_profile_id = any (v_profiles))
     or exists (select 1 from public.print_jobs where tablet_profile_id = any (v_profiles))
     or exists (select 1 from public.sold_out where tablet_profile_id = any (v_profiles))
     or exists (select 1 from public.sync_ops where tablet_profile_id = any (v_profiles))
     or exists (select 1 from public.seq_gaps where tablet_profile_id = any (v_profiles))
     -- Nhật ký đăng nhập / vào chế độ chủ được xóa cùng quầy (chủ đã đồng ý 09/12); nhật ký khác thì dừng.
     or exists (select 1 from public.audit_log where tablet_profile_id = any (v_profiles)
                  and action not in ('tablet_login', 'owner_mode')) then
    raise exception 'Quầy cần xóa còn đơn / ca / lệnh in / hết món / nhật ký bán hàng';
  end if;
  if exists (select 1 from public.order_items where product_id = any (v_products))
     or exists (select 1 from public.order_items i, jsonb_array_elements(i.toppings_snap) x
                 where (x ->> 'id')::uuid = any (v_toppings))
     or exists (select 1 from public.sold_out where item_id = any (v_products || v_toppings)) then
    raise exception 'Menu cần xóa còn món đã bán / đã báo hết';
  end if;
  if exists (select 1 from public.tablet_profiles where menu_id = any (v_menus) and not id = any (v_profiles)) then
    raise exception 'Menu cần xóa đang được quầy khác dùng';
  end if;

  foreach t in array array['audit_log', 'tablet_profiles', 'menus', 'products', 'toppings', 'combos'] loop
    execute format('alter table public.%I disable trigger forbid_delete', t);
  end loop;

  delete from public.audit_log where tablet_profile_id = any (v_profiles);
  delete from public.owner_mode_devices where tablet_profile_id = any (v_profiles);
  delete from public.owner_device_pins where tablet_profile_id = any (v_profiles);
  delete from public.tablet_profiles where id = any (v_profiles);
  delete from public.product_tags where product_id = any (v_products);
  delete from public.combos where menu_id = any (v_menus);
  delete from public.products where menu_id = any (v_menus);
  delete from public.toppings where menu_id = any (v_menus);
  delete from public.menus where id = any (v_menus);
  delete from auth.users where id = any (v_users);

  foreach t in array array['audit_log', 'tablet_profiles', 'menus', 'products', 'toppings', 'combos'] loop
    execute format('alter table public.%I enable trigger forbid_delete', t);
  end loop;

  if exists (select 1 from public.tablet_profiles where menu_id is null) then
    raise exception 'Còn quầy chưa có menu (quầy không có điểm bán nào)';
  end if;
end $$;

alter table public.tablet_profiles alter column menu_id set not null;

-- ---------------------------------------------------------------- RLS: tablet chỉ đọc menu của quầy mình

create function private.my_menu_id() returns uuid
language sql stable security definer set search_path = public, private as $$
  select menu_id from public.tablet_profiles where id = private.my_tablet_profile_id()
$$;
revoke execute on function private.my_menu_id() from public, anon;
grant execute on function private.my_menu_id() to authenticated;

drop policy catalog_read on public.menus;
drop policy catalog_read on public.products;
drop policy catalog_read on public.toppings;
drop policy catalog_read on public.combos;
create policy catalog_read on public.menus for select to authenticated
  using (private.is_owner() or id = private.my_menu_id());
create policy catalog_read on public.products for select to authenticated
  using (private.is_owner() or menu_id = private.my_menu_id());
create policy catalog_read on public.toppings for select to authenticated
  using (private.is_owner() or menu_id = private.my_menu_id());
create policy catalog_read on public.combos for select to authenticated
  using (private.is_owner() or menu_id = private.my_menu_id());

-- ---------------------------------------------------------------- sync_push: tạo / sửa đơn

-- Như bản 20261207000001_ship_address_optional, bỏ điểm bán: menu = menu của quầy.
-- Client cũ còn gửi `point_id` thì bị bỏ qua.
create or replace function private.op_create_order(p_profile uuid, p jsonb, p_at timestamptz) returns void
language plpgsql as $$
declare
  o jsonb := p -> 'order';
  v_id uuid := private.as_uuid(o ->> 'id', 'order');
  v_shift public.shifts := private.require_shift(p_profile, private.as_uuid(o ->> 'opened_shift_id', 'shift'));
  v_total int := private.as_int(o ->> 'total', 'total', 0);
  v_seq int;
  v_code text;
  v_address text;
  v_fee int;
  v_mode text;
  v_payout int;
  v_customer uuid;
  v_menu uuid := (select menu_id from public.tablet_profiles where id = p_profile);
  v_calc int;
begin
  if exists (select 1 from public.orders where id = v_id) then perform private.reject('order_exists'); end if;
  if v_shift.status <> 'open' then perform private.reject('shift_not_open'); end if;
  v_address := private.order_address(o);
  v_fee := private.order_ship_fee(o);
  v_mode := private.order_ship_mode(o);
  v_payout := private.order_ship_payout(o);
  if v_shift.opened_at > p_at + interval '5 minutes' then perform private.reject('bad_shift'); end if;
  v_customer := private.order_customer(case when o ->> 'dine_type' = 'delivery' then p -> 'customer' end, v_address, v_shift.id, p_profile, p_at);

  -- Số thứ tự + mã đơn: server cấp (sync_push giữ khóa theo hồ sơ tablet ⇒ không trùng giữa các máy).
  v_seq := coalesce((select max(device_seq) from public.orders where tablet_profile_id = p_profile), 0) + 1;
  v_code := private.new_order_code(p_profile, p_at);

  insert into public.orders (id, device_seq, tablet_profile_id, code, label, table_no, dine_type, address,
                             customer_id, status, opened_shift_id, created_at, ship_fee, ship_mode, ship_payout, total)
  values (v_id, v_seq, p_profile, v_code, left(nullif(trim(o ->> 'label'), ''), 40),
          left(nullif(trim(o ->> 'table_no'), ''), 10), o ->> 'dine_type', v_address, v_customer, 'open', v_shift.id, p_at,
          v_fee, v_mode, v_payout, v_total);

  v_calc := private.write_items(v_id, v_menu, p -> 'items', p_at);
  if v_calc + v_fee <> v_total then perform private.reject('total_mismatch'); end if;

  perform private.audit('order_create', 'order', v_id, null, private.order_json(v_id), p_at, 'staff', v_shift.id, p_profile);
  if o ->> 'dine_type' = 'delivery' then perform private.notify_delivery(v_id, v_shift.id, false, p_at); end if;
end $$;

create or replace function private.op_update_order(p_profile uuid, p jsonb, p_at timestamptz) returns void
language plpgsql as $$
declare
  o public.orders := private.require_open_order(p_profile, private.as_uuid(p ->> 'order_id', 'order'));
  v_before jsonb := private.order_json(o.id);
  v_menu uuid := (select menu_id from public.tablet_profiles where id = o.tablet_profile_id);
  v_total int := private.as_int(p ->> 'total', 'total', 0);
  v_address text;
  v_fee int;
  v_mode text;
  v_payout int;
  v_customer uuid;
  v_calc int;
  v_shift uuid := coalesce(private.current_shift_id(p_profile), o.opened_shift_id);
begin
  v_address := private.order_address(p);
  v_fee := private.order_ship_fee(p);
  v_mode := private.order_ship_mode(p);
  v_payout := private.order_ship_payout(p);
  v_customer := private.order_customer(case when p ->> 'dine_type' = 'delivery' then p -> 'customer' end, v_address, v_shift, p_profile, p_at);

  v_calc := private.write_items(o.id, v_menu, p -> 'items', p_at);
  if v_calc + v_fee <> v_total then perform private.reject('total_mismatch'); end if;

  update public.orders set
    dine_type = p ->> 'dine_type', address = v_address, customer_id = v_customer,
    label = left(nullif(trim(p ->> 'label'), ''), 40), table_no = left(nullif(trim(p ->> 'table_no'), ''), 10),
    ship_fee = v_fee, ship_mode = v_mode, ship_payout = v_payout, total = v_total
  where id = o.id;

  perform private.audit('order_update', 'order', o.id, v_before, private.order_json(o.id), p_at, 'staff', v_shift, p_profile);
  -- Đơn vừa chuyển sang ship, đổi địa chỉ / khách / kiểu ship / tiền trả shipper ⇒ báo lại
  -- (sửa món / đổi phí thôi thì không báo).
  if p ->> 'dine_type' = 'delivery' and (o.dine_type <> 'delivery' or v_address is distinct from o.address or v_customer is distinct from o.customer_id
                                or v_mode is distinct from o.ship_mode or v_payout is distinct from o.ship_payout) then
    perform private.notify_delivery(o.id, v_shift, o.dine_type = 'delivery', p_at);
  end if;
end $$;

-- Tin đơn ship: bỏ `point_name`.
create or replace function private.notify_delivery(p_order uuid, p_shift uuid, p_updated boolean, p_at timestamptz) returns void
language sql as $$
  select private.notify('delivery_order', private.shift_ctx(p_shift) || jsonb_build_object(
    'order', private.order_json(p_order),
    'customer', (select jsonb_build_object('id', c.id, 'label', private.customer_label(c.id), 'phone', c.phone)
                   from public.orders o join public.customers c on c.id = o.customer_id where o.id = p_order),
    'updated', p_updated), p_at)
$$;

-- ---------------------------------------------------------------- chủ sửa đơn đã thu: menu = menu của quầy

create or replace function public.owner_edit_order(
  p_order uuid,
  p_items jsonb default null,
  p_payment_method text default null,
  p_customer_id uuid default null,
  p_cash_given int default null,
  p_ship_mode text default null,
  p_ship_fee int default null,
  p_ship_payout int default null
) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  o public.orders;
  v_before jsonb;
  v_after jsonb;
  v_method text;
  v_total int;
  v_items int;
  v_ship jsonb;
  v_mode text;
  v_fee int;
  v_payout int;
  v_menu uuid;
  v_shifts uuid[];
  v_rec_before jsonb := '{}';
  v_rec_after jsonb := '{}';
  sid uuid;
begin
  perform private.require_owner();
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Không có đơn' using errcode = 'P0002'; end if;
  if o.status <> 'paid' then raise exception 'Chỉ sửa được đơn đã thanh toán' using errcode = '22023'; end if;

  v_before := private.order_json(o.id);
  v_shifts := array(select distinct x from unnest(array[o.opened_shift_id, o.paid_shift_id]) x
                     where exists (select 1 from public.shifts where id = x and status = 'closed'));
  foreach sid in array v_shifts loop
    v_rec_before := v_rec_before || jsonb_build_object(sid::text, private.reconcile_shift(sid));
  end loop;

  -- Kiểu ship / phí / tiền trả shipper: giữ nguyên phần không gửi; về Quán ship ⇒ bỏ tiền trả shipper.
  v_mode := coalesce(p_ship_mode, o.ship_mode);
  v_ship := jsonb_build_object(
    'dine_type', o.dine_type, 'ship_mode', v_mode, 'ship_fee', coalesce(p_ship_fee, o.ship_fee),
    'ship_payout', case when p_ship_payout is not null then p_ship_payout
                        when v_mode = 'external' and o.ship_payout > 0 then o.ship_payout end);
  begin
    v_fee := private.order_ship_fee(v_ship);
    v_mode := private.order_ship_mode(v_ship);
    v_payout := private.order_ship_payout(v_ship);
  exception when sqlstate 'LD001' then
    raise exception '%', case sqlerrm when 'bad_ship_payout' then 'Chưa chọn tiền trả shipper hợp lệ'
                                     when 'bad_ship_fee' then 'Phí ship không hợp lệ'
                                     else 'Kiểu ship không hợp lệ' end using errcode = '22023';
  end;

  v_items := o.total - o.ship_fee;
  if p_items is not null then
    select menu_id into v_menu from public.tablet_profiles where id = o.tablet_profile_id;
    begin
      v_items := private.write_items(o.id, v_menu, p_items, now());
    exception when sqlstate 'LD001' then
      raise exception 'Món không hợp lệ: %', sqlerrm using errcode = '22023';
    end;
  end if;
  v_total := v_items + v_fee;

  v_method := coalesce(p_payment_method, o.payment_method);
  if v_method not in ('cash', 'transfer', 'debt') then raise exception 'Hình thức không hợp lệ' using errcode = '22023'; end if;
  if v_method = 'debt' and coalesce(p_customer_id, o.customer_id) is null then
    raise exception 'Ghi nợ cần khách' using errcode = '22023';
  end if;

  update public.orders set
    total = v_total,
    ship_fee = v_fee,
    ship_mode = v_mode,
    ship_payout = v_payout,
    payment_method = v_method,
    customer_id = case when v_method = 'debt' then coalesce(p_customer_id, o.customer_id)
                       when o.dine_type = 'delivery' then o.customer_id end,
    cash_given = case when v_method = 'cash' then greatest(coalesce(p_cash_given, o.cash_given, v_total), v_total) end,
    owner_edited = true
  where id = o.id;

  v_after := private.order_json(o.id);
  perform private.audit('owner_edit_order', 'order', o.id, v_before, v_after, now(), 'owner', o.paid_shift_id, o.tablet_profile_id);

  foreach sid in array v_shifts loop
    perform private.mark_recalculated(sid);
    v_rec_after := v_rec_after || jsonb_build_object(sid::text, private.reconcile_shift(sid));
  end loop;

  perform private.notify('owner_edit', jsonb_build_object(
    'order_id', o.id, 'order_code', o.code,
    'tablet_name', (select name from public.tablet_profiles where id = o.tablet_profile_id),
    'before', v_before, 'after', v_after,
    'recalculated', jsonb_build_object('before', v_rec_before, 'after', v_rec_after)));

  return v_after;
end $$;

-- ---------------------------------------------------------------- hết món theo quầy

drop function public.sold_out_today();
create function public.sold_out_today()
returns table (tablet_profile_id uuid, item_kind text, item_id uuid, day date, at timestamptz)
language sql stable security definer set search_path = public, private as $$
  select s.tablet_profile_id, s.item_kind, s.item_id, s.day, s.at
    from public.sold_out s
   where s.day = private.business_date(now())
     and s.cleared_at is null
     and (private.is_owner() or s.tablet_profile_id = private.my_tablet_profile_id())
$$;
revoke execute on function public.sold_out_today() from public, anon;
grant execute on function public.sold_out_today() to authenticated;

-- Như bản 20261120000003_sold_out, khóa theo quầy thay vì điểm bán. Client cũ còn gửi `point_id` thì bị bỏ qua.
create or replace function private.op_set_sold_out(p_profile uuid, p jsonb, p_at timestamptz) returns void
language plpgsql as $$
declare
  v_shift public.shifts := private.require_shift(p_profile, private.as_uuid(p ->> 'shift_id', 'shift'));
  v_kind text := p ->> 'item_kind';
  v_item uuid := private.as_uuid(p ->> 'item_id', 'item');
  v_day date := private.business_date(p_at);
  v_on boolean;
  v_menu uuid := (select menu_id from public.tablet_profiles where id = p_profile);
  v_name text;
  v_prev public.sold_out;
begin
  if v_shift.status <> 'open' then perform private.reject('shift_not_open'); end if;
  if coalesce(jsonb_typeof(p -> 'sold_out'), '') <> 'boolean' then perform private.reject('bad_sold_out'); end if;
  v_on := (p ->> 'sold_out')::boolean;
  if coalesce(v_kind, '') not in ('product', 'topping') then perform private.reject('bad_item_kind'); end if;
  if v_kind = 'product' then
    select name into v_name from public.products where id = v_item and menu_id = v_menu;
  else
    select name into v_name from public.toppings where id = v_item and menu_id = v_menu;
  end if;
  if v_name is null then perform private.reject('bad_item'); end if;

  select * into v_prev from public.sold_out
   where tablet_profile_id = p_profile and item_kind = v_kind and item_id = v_item and day = v_day;

  if v_on then
    -- Đã báo hết (vd. máy khác cùng quầy vừa bấm) ⇒ không ghi thêm.
    if found and v_prev.cleared_at is null then return; end if;
    insert into public.sold_out (tablet_profile_id, item_kind, item_id, day, at, shift_id)
    values (p_profile, v_kind, v_item, v_day, p_at, v_shift.id)
    on conflict (tablet_profile_id, item_kind, item_id, day) do update
      set at = excluded.at, shift_id = excluded.shift_id, cleared_at = null, cleared_shift_id = null;
  else
    if not found or v_prev.cleared_at is not null then return; end if;
    update public.sold_out set cleared_at = p_at, cleared_shift_id = v_shift.id
     where tablet_profile_id = p_profile and item_kind = v_kind and item_id = v_item and day = v_day;
  end if;

  perform private.audit(case when v_on then 'sold_out_set' else 'sold_out_clear' end, v_kind, v_item, null,
                        jsonb_build_object('item_kind', v_kind, 'name', v_name, 'day', v_day,
                                           'tablet_name', (select name from public.tablet_profiles where id = p_profile)),
                        p_at, 'staff', v_shift.id, p_profile);
end $$;

-- ---------------------------------------------------------------- in: bỏ tên điểm bán

create or replace function private.print_doc(p_order uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'order_id', o.id,
    'code', o.code,
    'status', o.status,
    'dine_type', o.dine_type,
    'label', o.label,
    'table_no', o.table_no,
    'created_at', o.created_at,
    'paid_at', o.paid_at,
    'edited_at', (select max(a.at) from public.audit_log a
                   where a.entity = 'order' and a.entity_id = o.id and a.action = 'order_update'),
    'ship_fee', o.ship_fee,
    'total', o.total,
    'transfer', coalesce(o.payment_method = 'transfer', false),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', i.name_snap, 'qty', i.qty, 'unit_price', i.unit_price_snap,
               'toppings', coalesce((select jsonb_agg(jsonb_build_object('name', t ->> 'name', 'price', (t ->> 'price')::int))
                                       from jsonb_array_elements(i.toppings_snap) t), '[]'::jsonb))
             order by i.sort, i.id)
        from public.order_items i where i.order_id = o.id and i.removed_at is null), '[]'::jsonb))
  from public.orders o
  where o.id = p_order
$$;

-- ---------------------------------------------------------------- doanh thu theo quầy

drop function private.revenue_json(tstzrange, uuid);
create function private.revenue_json(r tstzrange, p_profile uuid default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'total', coalesce(sum(total), 0),
    'cash', coalesce(sum(total) filter (where payment_method = 'cash'), 0),
    'transfer', coalesce(sum(total) filter (where payment_method = 'transfer'), 0),
    'debt', coalesce(sum(total) filter (where payment_method = 'debt'), 0),
    'ship_fee', coalesce(sum(ship_fee), 0),
    'ship', private.ship_stats(coalesce(array_agg(o), '{}')),
    'orders', count(*))
  from public.orders o
  where status = 'paid' and paid_at <@ r and (p_profile is null or tablet_profile_id = p_profile)
$$;

-- `by_profile`: mọi quầy (client chỉ hiện khi ≥ 2 quầy).
create or replace function public.owner_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  d date := private.business_date(now());
  r tstzrange := private.day_range(d);
  st public.settings;
begin
  perform private.require_owner();
  select * into st from public.settings limit 1;
  return jsonb_build_object(
    'date', d,
    'server_now', now(),
    'wait', jsonb_build_object('yellow_min', coalesce(st.wait_yellow_min, 5), 'red_min', coalesce(st.wait_red_min, 10)),
    'revenue', private.revenue_json(r),
    'by_profile', coalesce((
      select jsonb_agg(jsonb_build_object('profile_id', t.id, 'profile_name', t.name) || private.revenue_json(r, t.id)
                       order by t.name)
        from public.tablet_profiles t), '[]'),
    'debt_collected', (
      select jsonb_build_object(
        'cash', coalesce(sum(amount) filter (where method = 'cash'), 0),
        'transfer', coalesce(sum(amount) filter (where method = 'transfer'), 0))
        from public.debt_payments where at <@ r),
    'deleted', (
      select jsonb_build_object(
        'count', count(*),
        'served', count(*) filter (where served_at is not null and served_at < deleted_at))
        from public.orders where status = 'deleted' and deleted_at <@ r),
    'open_shifts', coalesce((
      select jsonb_agg(private.shift_ctx(s.id) order by s.opened_at)
        from public.shifts s where s.status = 'open'), '[]'),
    'active_orders', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'code', o.code, 'label', o.label, 'status', o.status,
               'created_at', o.created_at, 'served_at', o.served_at, 'total', o.total,
               'tablet_name', tp.name)
             order by o.created_at)
        from public.orders o
        join public.tablet_profiles tp on tp.id = o.tablet_profile_id
       where o.status in ('open', 'served')), '[]'));
end $$;

drop function public.owner_orders(date, uuid, uuid, text, text, int);
create function public.owner_orders(
  p_date date default null,
  p_profile uuid default null,
  p_staff uuid default null,
  p_method text default null,
  p_status text default null,
  p_limit int default 300
) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare r tstzrange := case when p_date is null then null else private.day_range(p_date) end;
begin
  perform private.require_owner();
  return coalesce((
    select jsonb_agg(x order by (x ->> 'at')::timestamptz desc, x ->> 'id' desc) from (
      select jsonb_build_object(
        'id', o.id, 'code', o.code, 'label', o.label, 'status', o.status, 'dine_type', o.dine_type,
        'tablet_profile_id', o.tablet_profile_id, 'tablet_name', tp.name,
        'total', o.total, 'ship_fee', o.ship_fee, 'ship_mode', o.ship_mode, 'ship_payout', o.ship_payout,
        'payment_method', o.payment_method, 'owner_edited', o.owner_edited,
        'created_at', o.created_at, 'served_at', o.served_at, 'paid_at', o.paid_at,
        'deleted_at', o.deleted_at, 'delete_reason', o.delete_reason,
        'at', coalesce(o.paid_at, o.deleted_at, o.created_at),
        'opened_by', so_st.name, 'paid_by', sp_st.name,
        'customer_label', case when o.customer_id is not null then private.customer_label(o.customer_id) end,
        'items', coalesce((
          select jsonb_agg(jsonb_build_object('name_snap', i.name_snap, 'qty', i.qty, 'toppings_snap', i.toppings_snap)
                           order by i.sort, i.id)
            from public.order_items i where i.order_id = o.id and i.removed_at is null), '[]')) x
      from public.orders o
      join public.tablet_profiles tp on tp.id = o.tablet_profile_id
      join public.shifts so on so.id = o.opened_shift_id
      join public.staff so_st on so_st.id = so.staff_id
      left join public.shifts sp on sp.id = o.paid_shift_id
      left join public.staff sp_st on sp_st.id = sp.staff_id
      where (r is null or coalesce(o.paid_at, o.deleted_at, o.created_at) <@ r)
        and (p_profile is null or o.tablet_profile_id = p_profile)
        and (p_staff is null or so.staff_id = p_staff or sp.staff_id = p_staff)
        and (p_method is null or o.payment_method = p_method)
        and (p_status is null or o.status = p_status)
      order by coalesce(o.paid_at, o.deleted_at, o.created_at) desc, o.id desc
      limit greatest(1, least(coalesce(p_limit, 300), 1000))) t), '[]');
end $$;
revoke execute on function public.owner_orders(date, uuid, uuid, text, text, int) from public, anon;
grant execute on function public.owner_orders(date, uuid, uuid, text, text, int) to authenticated;

-- Như bản 20261117000006_dashboard: `by_day_point` → `by_day_profile`, `bank_check[].points` → `profiles`.
create or replace function public.owner_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  r tstzrange := tstzrange(lower(private.day_range(p_from)), upper(private.day_range(p_to)), '[)');
begin
  perform private.require_owner();
  if p_to < p_from then raise exception 'Khoảng ngày không hợp lệ' using errcode = '22023'; end if;
  return jsonb_build_object(
    'range', jsonb_build_object('from', lower(r), 'to', upper(r), 'from_date', p_from, 'to_date', p_to),
    'revenue', private.revenue_json(r),
    'by_day_profile', coalesce((
      select jsonb_agg(x order by x ->> 'date', x ->> 'profile_name') from (
        select jsonb_build_object(
          'date', private.business_date(o.paid_at), 'profile_id', t.id, 'profile_name', t.name,
          'total', sum(o.total),
          'cash', coalesce(sum(o.total) filter (where o.payment_method = 'cash'), 0),
          'transfer', coalesce(sum(o.total) filter (where o.payment_method = 'transfer'), 0),
          'debt', coalesce(sum(o.total) filter (where o.payment_method = 'debt'), 0),
          'orders', count(*)) x
        from public.orders o join public.tablet_profiles t on t.id = o.tablet_profile_id
        where o.status = 'paid' and o.paid_at <@ r
        group by private.business_date(o.paid_at), t.id, t.name) t), '[]'),
    'bank_check', coalesce((
      with tr as (
        select private.business_date(o.paid_at) d, o.tablet_profile_id, sum(o.total) amount, count(*) n
          from public.orders o
         where o.status = 'paid' and o.payment_method = 'transfer' and o.paid_at <@ r
         group by 1, 2),
      dp as (
        select private.business_date(at) d, sum(amount) amount, count(*) n
          from public.debt_payments where method = 'transfer' and at <@ r group by 1),
      days as (select d from tr union select d from dp)
      select jsonb_agg(jsonb_build_object(
               'date', days.d,
               'profiles', coalesce((
                 select jsonb_agg(jsonb_build_object('profile_id', t.id, 'profile_name', t.name, 'amount', tr.amount, 'orders', tr.n)
                                  order by t.name)
                   from tr join public.tablet_profiles t on t.id = tr.tablet_profile_id where tr.d = days.d), '[]'),
               'debt_payments', coalesce((select jsonb_build_object('amount', dp.amount, 'count', dp.n) from dp where dp.d = days.d),
                                         jsonb_build_object('amount', 0, 'count', 0)),
               'total', coalesce((select sum(amount) from tr where tr.d = days.d), 0)
                      + coalesce((select amount from dp where dp.d = days.d), 0))
             order by days.d)
        from days), '[]'),
    'by_staff', coalesce((
      select jsonb_agg(x order by x ->> 'staff_name') from (
        select jsonb_build_object(
          'staff_id', st.id, 'staff_name', st.name, 'active', st.active,
          'total', coalesce(sum(o.total), 0),
          'cash', coalesce(sum(o.total) filter (where o.payment_method = 'cash'), 0),
          'transfer', coalesce(sum(o.total) filter (where o.payment_method = 'transfer'), 0),
          'debt', coalesce(sum(o.total) filter (where o.payment_method = 'debt'), 0),
          'orders', count(o.id),
          'debt_collected', coalesce((
            select sum(dp.amount) from public.debt_payments dp join public.shifts s2 on s2.id = dp.shift_id
             where s2.staff_id = st.id and dp.at <@ r), 0),
          'edits', (select count(*) from public.audit_log a where a.staff_id = st.id and a.action = 'order_update' and a.at <@ r),
          'deletes', (select count(*) from public.audit_log a where a.staff_id = st.id and a.action = 'order_delete' and a.at <@ r)) x
        from public.staff st
        left join public.shifts s on s.staff_id = st.id
        left join public.orders o on o.paid_shift_id = s.id and o.status = 'paid' and o.paid_at <@ r
        group by st.id, st.name, st.active) t
      where (x ->> 'active')::boolean or (x ->> 'orders')::int > 0 or (x ->> 'edits')::int > 0 or (x ->> 'deletes')::int > 0), '[]'),
    'by_shift', coalesce((
      select jsonb_agg(private.shift_ctx(s.id) || jsonb_build_object(
               'status', s.status, 'recalculated_at', s.recalculated_at, 'reconcile', private.reconcile_shift(s.id))
             order by s.opened_at)
      from public.shifts s where s.opened_at <@ r), '[]'),
    'top_products', coalesce((
      select jsonb_agg(x order by (x ->> 'qty')::int desc, x ->> 'name') from (
        select jsonb_build_object('product_id', i.product_id, 'name', max(i.name_snap), 'qty', sum(i.qty),
                                  'revenue', sum(i.qty * (i.unit_price_snap + coalesce(
                                    (select sum((t ->> 'price')::int) from jsonb_array_elements(i.toppings_snap) t), 0)))) x
        from public.order_items i join public.orders o on o.id = i.order_id
        where o.status = 'paid' and o.paid_at <@ r and i.removed_at is null
        group by i.product_id
        order by sum(i.qty) desc
        limit 50) t), '[]')
  );
end $$;

-- Tổng kết ngày (Telegram): `by_point` → `by_profile` (Telegram chỉ in khi ≥ 2 quầy).
create or replace function private.build_daily_summary(d date) returns jsonb
language sql stable as $$
  with r as (select private.day_range(d) rg)
  select jsonb_build_object(
    'date', d,
    'range', jsonb_build_object('from', lower(r.rg), 'to', upper(r.rg)),
    'revenue', jsonb_build_object(
      'total', coalesce((select sum(total) from public.orders where status = 'paid' and paid_at <@ r.rg), 0),
      'cash', coalesce((select sum(total) from public.orders where status = 'paid' and payment_method = 'cash' and paid_at <@ r.rg), 0),
      'transfer', coalesce((select sum(total) from public.orders where status = 'paid' and payment_method = 'transfer' and paid_at <@ r.rg), 0),
      'debt', coalesce((select sum(total) from public.orders where status = 'paid' and payment_method = 'debt' and paid_at <@ r.rg), 0)),
    'by_profile', coalesce((
      select jsonb_agg(jsonb_build_object('profile_name', t.name, 'total', x.total) order by t.name)
      from (select tablet_profile_id, sum(total) total from public.orders
             where status = 'paid' and paid_at <@ r.rg group by tablet_profile_id) x
      join public.tablet_profiles t on t.id = x.tablet_profile_id), '[]'),
    'profile_count', (select count(*) from public.tablet_profiles),
    'debt_collected', coalesce((select sum(amount) from public.debt_payments where at <@ r.rg), 0),
    'expenses', private.expense_stats(array(select id from public.shifts where opened_at <@ r.rg)),
    'deleted', jsonb_build_object(
      'count', (select count(*) from public.orders where status = 'deleted' and deleted_at <@ r.rg),
      'served', (select count(*) from public.orders where status = 'deleted' and deleted_at <@ r.rg
                   and served_at is not null and served_at < deleted_at)),
    'shifts', coalesce((
      select jsonb_agg(private.shift_ctx(s.id) || jsonb_build_object(
               'status', s.status, 'reconcile', private.reconcile_shift(s.id)) order by s.opened_at)
      from public.shifts s where s.opened_at <@ r.rg), '[]'),
    'open_orders', (select count(*) from public.orders where status in ('open', 'served')),
    'unresolved_gaps', (select count(*) from public.seq_gaps where resolved_at is null))
  from r
$$;
