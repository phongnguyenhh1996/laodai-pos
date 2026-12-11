-- Chủ sửa đơn thành Ghi nợ với khách nợ mới (SPEC 4.7): `owner_edit_order` nhận thêm `p_new_customer`
-- ({id, name, description?, phone?}). Có ⇒ tạo khách (tên bắt buộc) trong cùng giao dịch rồi gắn đơn,
-- bỏ qua `p_customer_id`. Chỉ khi hình thức sau sửa là Ghi nợ. Nhật ký `customer_create` ghi người làm là chủ.

drop function public.owner_edit_order(uuid, jsonb, text, uuid, int, text, int, int);

create function public.owner_edit_order(
  p_order uuid,
  p_items jsonb default null,
  p_payment_method text default null,
  p_customer_id uuid default null,
  p_cash_given int default null,
  p_ship_mode text default null,
  p_ship_fee int default null,
  p_ship_payout int default null,
  p_new_customer jsonb default null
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
  v_customer uuid;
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
  v_customer := coalesce(p_customer_id, o.customer_id);
  if p_new_customer is not null then
    if v_method <> 'debt' then raise exception 'Khách mới chỉ dùng khi Ghi nợ' using errcode = '22023'; end if;
    if jsonb_typeof(p_new_customer) <> 'object' or length(trim(coalesce(p_new_customer ->> 'name', ''))) = 0 then
      raise exception 'Khách mới cần tên' using errcode = '22023';
    end if;
    begin
      v_customer := (p_new_customer ->> 'id')::uuid;
    exception when others then
      raise exception 'Mã khách không hợp lệ' using errcode = '22023';
    end;
    if v_customer is null then raise exception 'Mã khách không hợp lệ' using errcode = '22023'; end if;
    if exists (select 1 from public.customers where id = v_customer) then
      raise exception 'Khách đã có' using errcode = '23505';
    end if;
    insert into public.customers (id, name, description, phone)
    values (v_customer, left(trim(p_new_customer ->> 'name'), 60), left(nullif(trim(p_new_customer ->> 'description'), ''), 80),
            left(nullif(trim(p_new_customer ->> 'phone'), ''), 20));
    perform private.audit('customer_create', 'customer', v_customer, null,
                          (select to_jsonb(x) from public.customers x where id = v_customer), now(), 'owner', o.paid_shift_id, o.tablet_profile_id);
  end if;
  if v_method = 'debt' and v_customer is null then
    raise exception 'Ghi nợ cần khách' using errcode = '22023';
  end if;

  update public.orders set
    total = v_total,
    ship_fee = v_fee,
    ship_mode = v_mode,
    ship_payout = v_payout,
    payment_method = v_method,
    customer_id = case when v_method = 'debt' then v_customer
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

revoke execute on function public.owner_edit_order(uuid, jsonb, text, uuid, int, text, int, int, jsonb) from public, anon;
grant execute on function public.owner_edit_order(uuid, jsonb, text, uuid, int, text, int, int, jsonb) to authenticated;
