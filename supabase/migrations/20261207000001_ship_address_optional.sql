-- Đơn ship không còn bắt buộc địa chỉ (SPEC 4.2): địa chỉ, khách đều tùy chọn.
-- - Bỏ ràng buộc `orders_delivery_address`; `order_address` không còn từ chối `address_required`.
-- - "Là đơn ship" xét theo `dine_type`, không theo địa chỉ: khách chỉ gắn vào đơn ship (kể cả không có địa chỉ),
--   Telegram báo khi tạo đơn ship / chuyển sang ship / đổi địa chỉ, khách, kiểu ship, tiền trả shipper.
-- - Đơn ship không có địa chỉ không xóa địa chỉ đã lưu của khách.

alter table public.orders drop constraint orders_delivery_address;

-- Kiểm loại đơn; trả địa chỉ đã chuẩn hóa (null nếu không phải đơn ship hoặc để trống).
create or replace function private.order_address(p jsonb) returns text
language plpgsql stable as $$
begin
  if coalesce(p ->> 'dine_type', '') not in ('dinein', 'takeaway', 'delivery') then perform private.reject('bad_dine_type'); end if;
  if p ->> 'dine_type' <> 'delivery' then return null; end if;
  return left(nullif(trim(p ->> 'address'), ''), 200);
end $$;

-- Như bản 20261119000001_delivery_customer; người gọi chỉ truyền khách cho đơn ship.
-- Địa chỉ đơn trống ⇒ không ghi đè địa chỉ đã lưu của khách.
create or replace function private.order_customer(
  p_customer jsonb, p_address text, p_shift uuid, p_profile uuid, p_at timestamptz
) returns uuid
language plpgsql as $$
declare
  v_id uuid;
  v_before jsonb;
begin
  if p_customer is null or jsonb_typeof(p_customer) <> 'object' then return null; end if;
  v_id := private.as_uuid(p_customer ->> 'id', 'customer');
  if not exists (select 1 from public.customers where id = v_id) then
    if length(trim(coalesce(p_customer ->> 'name', ''))) = 0 then perform private.reject('customer_required'); end if;
    insert into public.customers (id, name, description, phone, address, created_by_shift_id)
    values (v_id, left(trim(p_customer ->> 'name'), 60), left(nullif(trim(p_customer ->> 'description'), ''), 80),
            left(nullif(trim(p_customer ->> 'phone'), ''), 20), p_address, p_shift);
    perform private.audit('customer_create', 'customer', v_id, null,
                          (select to_jsonb(x) from public.customers x where id = v_id), p_at, 'staff', p_shift, p_profile);
  else
    -- Khách đã gộp vào khách khác ⇒ gắn đơn cho khách gốc.
    while (select merged_into_id from public.customers where id = v_id) is not null loop
      v_id := (select merged_into_id from public.customers where id = v_id);
    end loop;
    select to_jsonb(x) into v_before from public.customers x where id = v_id;
    if p_address is not null and v_before ->> 'address' is distinct from p_address then
      update public.customers set address = p_address where id = v_id;
      perform private.audit('customer_address', 'customer', v_id, v_before,
                            (select to_jsonb(x) from public.customers x where id = v_id), p_at, 'staff', p_shift, p_profile);
    end if;
  end if;
  return v_id;
end $$;

-- Như bản 20261124000001_ship_external, "là đơn ship" xét theo `dine_type` thay vì có địa chỉ.
create or replace function private.op_create_order(p_profile uuid, p jsonb, p_at timestamptz) returns void
language plpgsql as $$
declare
  o jsonb := p -> 'order';
  v_id uuid := private.as_uuid(o ->> 'id', 'order');
  v_point uuid := private.as_uuid(o ->> 'point_id', 'point');
  v_shift public.shifts := private.require_shift(p_profile, private.as_uuid(o ->> 'opened_shift_id', 'shift'));
  v_total int := private.as_int(o ->> 'total', 'total', 0);
  v_seq int;
  v_code text;
  v_address text;
  v_fee int;
  v_mode text;
  v_payout int;
  v_customer uuid;
  v_menu uuid;
  v_calc int;
begin
  if exists (select 1 from public.orders where id = v_id) then perform private.reject('order_exists'); end if;
  if v_shift.status <> 'open' then perform private.reject('shift_not_open'); end if;
  if not exists (select 1 from public.tablet_profiles where id = p_profile and v_point = any(point_ids)) then
    perform private.reject('point_not_allowed');
  end if;
  select menu_id into v_menu from public.points where id = v_point and active;
  if v_menu is null then perform private.reject('point_inactive'); end if;
  v_address := private.order_address(o);
  v_fee := private.order_ship_fee(o);
  v_mode := private.order_ship_mode(o);
  v_payout := private.order_ship_payout(o);
  if v_shift.opened_at > p_at + interval '5 minutes' then perform private.reject('bad_shift'); end if;
  v_customer := private.order_customer(case when o ->> 'dine_type' = 'delivery' then p -> 'customer' end, v_address, v_shift.id, p_profile, p_at);

  -- Số thứ tự + mã đơn: server cấp (sync_push giữ khóa theo hồ sơ tablet ⇒ không trùng giữa các máy).
  v_seq := coalesce((select max(device_seq) from public.orders where tablet_profile_id = p_profile), 0) + 1;
  v_code := private.new_order_code(p_profile, p_at);

  insert into public.orders (id, device_seq, tablet_profile_id, point_id, code, label, table_no, dine_type, address,
                             customer_id, status, opened_shift_id, created_at, ship_fee, ship_mode, ship_payout, total)
  values (v_id, v_seq, p_profile, v_point, v_code, left(nullif(trim(o ->> 'label'), ''), 40),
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
  v_point uuid := private.as_uuid(p ->> 'point_id', 'point');
  v_menu uuid;
  v_total int := private.as_int(p ->> 'total', 'total', 0);
  v_address text;
  v_fee int;
  v_mode text;
  v_payout int;
  v_customer uuid;
  v_calc int;
  v_shift uuid := coalesce(private.current_shift_id(p_profile), o.opened_shift_id);
begin
  if not exists (select 1 from public.tablet_profiles where id = p_profile and v_point = any(point_ids)) then
    perform private.reject('point_not_allowed');
  end if;
  select menu_id into v_menu from public.points where id = v_point;
  v_address := private.order_address(p);
  v_fee := private.order_ship_fee(p);
  v_mode := private.order_ship_mode(p);
  v_payout := private.order_ship_payout(p);
  v_customer := private.order_customer(case when p ->> 'dine_type' = 'delivery' then p -> 'customer' end, v_address, v_shift, p_profile, p_at);

  v_calc := private.write_items(o.id, v_menu, p -> 'items', p_at);
  if v_calc + v_fee <> v_total then perform private.reject('total_mismatch'); end if;

  update public.orders set
    point_id = v_point, dine_type = p ->> 'dine_type', address = v_address, customer_id = v_customer,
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
