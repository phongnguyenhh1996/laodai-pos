-- Thu nợ theo đơn (ADR 0012, SPEC 3, 4.5, 4.7, 5). Cửa một chiều: deploy migration trước, frontend sau.
-- - Bảng `debt_payment_orders`: mỗi lần thu nợ trả trọn một hoặc nhiều đơn; mỗi đơn chỉ trả một lần. Chỉ chủ đọc.
-- - Gán các lần thu cũ vào đơn theo cũ nhất trước (như `openDebtOrders`); gặp đơn trả dở / trả thừa ⇒ dừng.
-- - `owner_record_debt_payment` nhận danh sách đơn thay cho số tiền.
-- - Đơn nợ đã trả bị khóa: không đổi tiền / hình thức / khách / ca thu, không xóa, không chuyển nợ.
-- - Đối soát + báo cáo: đơn nợ đã trả tính vào TM / CK ở ca và ngày đã ghi nợ; TM chủ thu cộng vào két ca ghi nợ.
-- - Mẫu tin bill nợ trong Cài đặt.
-- `op_debt_payment` của tablet để nguyên (lần thu đó không gán đơn).

-- ---------------------------------------------------------------- bảng

create table public.debt_payment_orders (
  payment_id uuid not null references public.debt_payments (id),
  order_id uuid not null unique references public.orders (id),
  amount int not null check (amount >= 0),
  primary key (payment_id, order_id)
);

alter table public.debt_payment_orders enable row level security;
alter table public.debt_payment_orders force row level security;
revoke all on public.debt_payment_orders from anon, authenticated;
grant select on public.debt_payment_orders to authenticated;
create policy owner_read on public.debt_payment_orders for select to authenticated using (private.is_owner());
create trigger forbid_delete before delete on public.debt_payment_orders
  for each row execute function private.forbid_delete();

alter table public.settings add column debt_bill_message text not null
  default 'Chào {khach}, {quan} gửi bill nợ, tổng còn {du_no}. Quét mã QR để chuyển khoản giúp quán nhé. Cảm ơn!'
  check (char_length(trim(debt_bill_message)) between 1 and 500);

-- ---------------------------------------------------------------- gán lần thu cũ

-- Gán mọi lần thu chưa gán đơn vào các đơn nợ chưa trả theo cũ nhất trước, theo khách gốc (gồm khách đã gộp).
-- Lần thu kết thúc giữa một đơn (đơn trả dở) hoặc vượt quá các đơn còn nợ ⇒ raise, không gán gì.
-- Dùng lại khi khôi phục bản sao lưu cũ chưa có `debt_payment_orders` (scripts/restore/lib.mjs).
create function private.allocate_legacy_debt_payments() returns int
language plpgsql as $$
declare
  v_root uuid;
  p record;
  o record;
  v_left int;
  v_n int := 0;
begin
  for v_root in select id from public.customers where merged_into_id is null order by id loop
    for p in
      with recursive tree as (
        select id from public.customers where id = v_root
        union
        select c.id from public.customers c join tree t on c.merged_into_id = t.id
      )
      select x.id, x.amount from public.debt_payments x
       where x.customer_id in (select id from tree)
         and not exists (select 1 from public.debt_payment_orders d where d.payment_id = x.id)
       order by x.at, x.id
    loop
      v_left := p.amount;
      while v_left > 0 loop
        with recursive tree as (
          select id from public.customers where id = v_root
          union
          select c.id from public.customers c join tree t on c.merged_into_id = t.id
        )
        select y.id, y.code, y.total into o from public.orders y
         where y.status = 'paid' and y.payment_method = 'debt' and y.customer_id in (select id from tree)
           and not exists (select 1 from public.debt_payment_orders d where d.order_id = y.id)
         order by y.paid_at, y.id
         limit 1;
        if not found then
          raise exception 'Lần thu nợ % (khách %) trả thừa % đ so với các đơn còn nợ', p.id, v_root, v_left;
        end if;
        if o.total > v_left then
          raise exception 'Lần thu nợ % (khách %) trả dở đơn % (còn % đ trong lần thu, đơn % đ)', p.id, v_root, o.code, v_left, o.total;
        end if;
        insert into public.debt_payment_orders (payment_id, order_id, amount) values (p.id, o.id, o.total);
        v_left := v_left - o.total;
        v_n := v_n + 1;
      end loop;
    end loop;
  end loop;
  return v_n;
end $$;

select private.allocate_legacy_debt_payments();

-- ---------------------------------------------------------------- khóa đơn nợ đã trả

-- Chặn ở tầng dữ liệu để mọi đường sửa (owner_edit_order, owner_delete_order, owner_transfer_debt, sau này) đều bị chặn.
create function private.lock_paid_debt_order() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.debt_payment_orders where order_id = old.id) and (
       new.status is distinct from old.status
    or new.total is distinct from old.total
    or new.payment_method is distinct from old.payment_method
    or new.customer_id is distinct from old.customer_id
    or new.paid_shift_id is distinct from old.paid_shift_id
    or new.paid_at is distinct from old.paid_at) then
    if new.status = 'deleted' then
      raise exception 'Đơn % đã được trả nợ, không xóa được', old.code using errcode = '22023';
    end if;
    raise exception 'Đơn đã được trả, không sửa được phần này' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger lock_paid_debt_order before update on public.orders
  for each row when (old.payment_method = 'debt') execute function private.lock_paid_debt_order();

-- Như bản 20261117000004_owner, thêm: từ chối đơn đã trả (thông báo rõ trước khi trigger chặn).
create or replace function public.owner_transfer_debt(p_order_ids uuid[], p_to uuid) returns void
language plpgsql security definer set search_path = public, private as $$
declare o public.orders; v_before jsonb;
begin
  perform private.require_owner();
  if not exists (select 1 from public.customers where id = p_to and merged_into_id is null) then
    raise exception 'Khách nhận không hợp lệ' using errcode = '22023';
  end if;
  for o in select * from public.orders where id = any(p_order_ids) for update loop
    if o.status <> 'paid' or o.payment_method <> 'debt' then
      raise exception 'Đơn % không phải khoản nợ', o.code using errcode = '22023';
    end if;
    if exists (select 1 from public.debt_payment_orders where order_id = o.id) then
      raise exception 'Đơn % đã được trả, không chuyển nợ được', o.code using errcode = '22023';
    end if;
    v_before := private.order_json(o.id);
    update public.orders set customer_id = p_to where id = o.id;
    perform private.audit('debt_transfer', 'order', o.id, v_before, private.order_json(o.id), now(), 'owner', null, o.tablet_profile_id);
  end loop;
  if (select count(*) from public.orders where id = any(p_order_ids)) <> cardinality(p_order_ids) then
    raise exception 'Có đơn không tồn tại' using errcode = 'P0002';
  end if;
end $$;

-- ---------------------------------------------------------------- thu nợ theo đơn

drop function public.owner_record_debt_payment(uuid, int, text);

-- Chủ thu nợ: trả trọn các đơn đã chọn. Số tiền = Σ tiền các đơn, tính ở server. Idempotent theo `p_id`
-- (gửi lại đúng nội dung ⇒ trả kết quả cũ; khác nội dung ⇒ lỗi). Trả {id, amount, order_codes, balance}.
create function public.owner_record_debt_payment(p_id uuid, p_customer uuid, p_order_ids uuid[], p_method text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  v_ids uuid[];
  v_amount int;
  v_codes text[];
  v_bad text;
  v_now timestamptz := now();
begin
  perform private.require_owner();
  if p_id is null then raise exception 'Thiếu mã lần thu' using errcode = '22023'; end if;
  if coalesce(p_method, '') not in ('cash', 'transfer') then raise exception 'Hình thức không hợp lệ' using errcode = '22023'; end if;
  v_ids := array(select distinct x from unnest(coalesce(p_order_ids, '{}')) x where x is not null order by 1);
  if cardinality(v_ids) = 0 then raise exception 'Chọn ít nhất một đơn' using errcode = '22023'; end if;

  -- Gửi lại (mạng chập chờn): cùng khách, cùng đơn, cùng hình thức ⇒ trả kết quả cũ.
  if exists (select 1 from public.debt_payments where id = p_id) then
    if exists (select 1 from public.debt_payments where id = p_id and customer_id = p_customer and method = p_method)
       and array(select order_id from public.debt_payment_orders where payment_id = p_id order by 1) = v_ids then
      return jsonb_build_object(
        'id', p_id,
        'amount', (select amount from public.debt_payments where id = p_id),
        'order_codes', to_jsonb(array(select o.code from public.debt_payment_orders d join public.orders o on o.id = d.order_id
                                       where d.payment_id = p_id order by o.paid_at, o.id)),
        'balance', private.customer_balance(p_customer));
    end if;
    raise exception 'Mã lần thu đã dùng cho lần thu khác' using errcode = '23505';
  end if;

  if not exists (select 1 from public.customers where id = p_customer) then
    raise exception 'Không có khách' using errcode = 'P0002';
  end if;

  perform 1 from public.orders where id = any(v_ids) order by id for update;
  if (select count(*) from public.orders where id = any(v_ids)) <> cardinality(v_ids) then
    raise exception 'Có đơn không tồn tại' using errcode = 'P0002';
  end if;

  with recursive tree as (
    select id from public.customers where id = p_customer
    union
    select c.id from public.customers c join tree t on c.merged_into_id = t.id
  )
  select o.code into v_bad from public.orders o
   where o.id = any(v_ids)
     and (o.status <> 'paid' or o.payment_method is distinct from 'debt' or o.customer_id not in (select id from tree))
   order by o.code limit 1;
  if v_bad is not null then
    raise exception 'Đơn % không phải khoản nợ của khách này', v_bad using errcode = '22023';
  end if;

  select o.code into v_bad from public.orders o join public.debt_payment_orders d on d.order_id = o.id
   where o.id = any(v_ids) order by o.code limit 1;
  if v_bad is not null then
    raise exception 'Đơn % đã được trả', v_bad using errcode = '22023';
  end if;

  select sum(total), array_agg(code order by paid_at, id) into v_amount, v_codes
    from public.orders where id = any(v_ids);
  if v_amount <= 0 then raise exception 'Số tiền phải lớn hơn 0' using errcode = '22023'; end if;

  insert into public.debt_payments (id, customer_id, amount, method, shift_id, at)
  values (p_id, p_customer, v_amount, p_method, null, v_now);
  insert into public.debt_payment_orders (payment_id, order_id, amount)
  select p_id, id, total from public.orders where id = any(v_ids);

  perform private.audit('debt_payment', 'customer', p_customer, null,
                        (select to_jsonb(x) from public.debt_payments x where id = p_id) || jsonb_build_object('order_codes', to_jsonb(v_codes)),
                        v_now, 'owner', null, null);
  perform private.notify('debt_paid', jsonb_build_object(
    'staff_name', 'Chủ', 'tablet_name', null,
    'customer_id', p_customer, 'customer_label', private.customer_label(p_customer),
    'amount', v_amount, 'method', p_method, 'balance', private.customer_balance(p_customer),
    'order_codes', to_jsonb(v_codes)));

  return jsonb_build_object('id', p_id, 'amount', v_amount, 'order_codes', to_jsonb(v_codes),
                            'balance', private.customer_balance(p_customer));
end $$;

revoke execute on function public.owner_record_debt_payment(uuid, uuid, uuid[], text) from public, anon;
grant execute on function public.owner_record_debt_payment(uuid, uuid, uuid[], text) to authenticated;

-- ---------------------------------------------------------------- doanh thu theo hình thức

-- Hình thức tính doanh thu của đơn: đơn nợ đã trả ⇒ hình thức của lần thu; còn lại ⇒ payment_method.
create function private.revenue_method(p_order uuid, p_method text) returns text
language sql stable as $$
  select case when p_method = 'debt' then coalesce((
    select p.method from public.debt_payment_orders d join public.debt_payments p on p.id = d.payment_id
     where d.order_id = p_order), 'debt')
  else p_method end
$$;

-- Như bản 20261214000001_so_phan: TM / CK / Nợ theo `revenue_method`.
create or replace function private.revenue_json(r tstzrange, p_profile uuid default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'total', coalesce(sum(total), 0),
    'cash', coalesce(sum(total) filter (where private.revenue_method(o.id, o.payment_method) = 'cash'), 0),
    'transfer', coalesce(sum(total) filter (where private.revenue_method(o.id, o.payment_method) = 'transfer'), 0),
    'debt', coalesce(sum(total) filter (where private.revenue_method(o.id, o.payment_method) = 'debt'), 0),
    'ship_fee', coalesce(sum(ship_fee), 0),
    'ship', private.ship_stats(coalesce(array_agg(o), '{}')),
    'orders', count(*),
    'portions', private.order_portions(coalesce(array_agg(o.id), '{}')))
  from public.orders o
  where status = 'paid' and paid_at <@ r and (p_profile is null or tablet_profile_id = p_profile)
$$;

-- ---------------------------------------------------------------- đối soát ca

-- Như bản 20261125000001_shift_expenses, thêm (ADR 0012):
-- - revenue: đơn nợ của ca đã trả chuyển từ Nợ sang TM / CK (theo hình thức lần thu), total không đổi;
-- - cash.expected: + TM chủ thu (shift_id null) cho đơn nợ của ca; lần thu có shift_id chỉ tính ở ca thu như cũ;
-- - debt_paid_after_close: TM chủ thu sau lúc đóng ca cho đơn của ca {cash, codes}.
create or replace function private.reconcile_shift(p_shift uuid) returns jsonb
language plpgsql stable as $$
declare
  s public.shifts;
  adj_cash int; adj_boxes int; adj_plates int; adj_cans int;
  rev_cash int; rev_tr int; rev_debt int; rev_fee int; payout int; paid_n int; ship jsonb;
  dc_cash int; dc_tr int;
  dp_cash int; dp_tr int; dp_owner_cash int; after_cash int; after_codes jsonb;
  ex_n int; ex_total int;
  pk_boxes int; pk_plates int; pk_cans int; del_n int; open_n int; das jsonb;
  expected int; used_b int; used_p int; used_c int;
begin
  select * into s from public.shifts where id = p_shift;
  if not found then return null; end if;

  select coalesce(sum(qty) filter (where kind = 'cash'), 0),
         coalesce(sum(qty) filter (where kind = 'boxes'), 0),
         coalesce(sum(qty) filter (where kind = 'plates'), 0),
         coalesce(sum(qty) filter (where kind = 'cans'), 0)
    into adj_cash, adj_boxes, adj_plates, adj_cans
    from public.shift_adjustments where shift_id = p_shift;

  -- Tiền: theo ca THU
  select coalesce(sum(total) filter (where payment_method = 'cash'), 0),
         coalesce(sum(total) filter (where payment_method = 'transfer'), 0),
         coalesce(sum(total) filter (where payment_method = 'debt'), 0),
         coalesce(sum(ship_fee), 0),
         coalesce(sum(ship_payout), 0),
         count(*),
         private.ship_stats(coalesce(array_agg(o), '{}'))
    into rev_cash, rev_tr, rev_debt, rev_fee, payout, paid_n, ship
    from public.orders o where status = 'paid' and paid_shift_id = p_shift;

  -- Lần thu nợ của nhân viên ở ca này (cũ, có shift_id).
  select coalesce(sum(amount) filter (where method = 'cash'), 0),
         coalesce(sum(amount) filter (where method = 'transfer'), 0)
    into dc_cash, dc_tr
    from public.debt_payments where shift_id = p_shift;

  -- Đơn nợ ghi ở ca này đã được trả (thu nợ theo đơn).
  select coalesce(sum(d.amount) filter (where p.method = 'cash'), 0),
         coalesce(sum(d.amount) filter (where p.method = 'transfer'), 0),
         coalesce(sum(d.amount) filter (where p.method = 'cash' and p.shift_id is null), 0),
         coalesce(sum(d.amount) filter (where p.method = 'cash' and p.shift_id is null
                                          and s.closed_at is not null and p.at > s.closed_at), 0),
         coalesce(jsonb_agg(o.code order by p.at, o.paid_at, o.id)
                    filter (where p.method = 'cash' and p.shift_id is null
                              and s.closed_at is not null and p.at > s.closed_at), '[]'::jsonb)
    into dp_cash, dp_tr, dp_owner_cash, after_cash, after_codes
    from public.debt_payment_orders d
    join public.debt_payments p on p.id = d.payment_id
    join public.orders o on o.id = d.order_id
   where o.status = 'paid' and o.payment_method = 'debt' and o.paid_shift_id = p_shift;

  select count(*), coalesce(sum(amount), 0)
    into ex_n, ex_total
    from public.shift_expenses where shift_id = p_shift and voided_at is null;

  -- Trả shipper ngoài và khoản chi đều là tiền mặt lấy từ két.
  expected := s.open_float + adj_cash + rev_cash + dc_cash + dp_owner_cash - payout - ex_total;

  -- Bao bì: theo ca MỞ đơn
  with op as (
    select o.id, o.code, o.status, o.served_at, o.deleted_at, private.order_packaging(o.id) pk
    from public.orders o where o.opened_shift_id = p_shift
  )
  select coalesce(sum((pk ->> 'boxes')::int) filter (where status <> 'deleted'), 0),
         coalesce(sum((pk ->> 'plates')::int) filter (where status <> 'deleted'), 0),
         coalesce(sum((pk ->> 'cans')::int) filter (where status <> 'deleted'), 0),
         count(*) filter (where status = 'deleted'),
         count(*) filter (where status in ('open', 'served')),
         coalesce(jsonb_agg(jsonb_build_object('order_id', id, 'code', code,
                    'boxes', (pk ->> 'boxes')::int, 'plates', (pk ->> 'plates')::int, 'cans', (pk ->> 'cans')::int)
                    order by deleted_at)
                  filter (where status = 'deleted' and served_at is not null and deleted_at is not null
                          and served_at < deleted_at), '[]'::jsonb)
    into pk_boxes, pk_plates, pk_cans, del_n, open_n, das
    from op;

  used_b := case when s.close_boxes_left is null then null else s.open_boxes + adj_boxes - s.close_boxes_left end;
  used_p := case when s.close_plates_left is null then null else s.open_plates + adj_plates - s.close_plates_left end;
  used_c := case when s.close_cans_left is null then null else s.open_cans + adj_cans - s.close_cans_left end;

  return jsonb_build_object(
    'count_items', to_jsonb(s.count_items),
    'revenue', jsonb_build_object('total', rev_cash + rev_tr + rev_debt,
                                  'cash', rev_cash + dp_cash, 'transfer', rev_tr + dp_tr, 'debt', rev_debt - dp_cash - dp_tr,
                                  'ship_fee', rev_fee),
    'ship', ship,
    'paid_orders', paid_n,
    'debt_collected', jsonb_build_object('cash', dc_cash, 'transfer', dc_tr),
    'debt_paid_after_close', jsonb_build_object('cash', after_cash, 'codes', after_codes),
    'expenses', jsonb_build_object('count', ex_n, 'total', ex_total),
    'cash', jsonb_build_object('expected', expected, 'counted', s.close_cash_counted,
                               'diff', s.close_cash_counted - expected),
    'boxes', jsonb_build_object('used', used_b, 'by_orders', pk_boxes, 'diff', used_b - pk_boxes),
    'plates', jsonb_build_object('used', used_p, 'by_orders', pk_plates, 'diff', used_p - pk_plates),
    'cans', jsonb_build_object('used', used_c, 'by_orders', pk_cans, 'diff', used_c - pk_cans),
    'deleted_count', del_n,
    'deleted_after_served', das,
    'open_orders', open_n
  );
end $$;

-- ---------------------------------------------------------------- báo cáo

-- Như bản 20261209000001_mot_khai_niem_quay: TM / CK / Nợ của by_day_profile, by_staff theo `revenue_method`.
-- bank_check giữ nguyên (tiền CK thật về theo ngày: đơn CK theo ngày thu, thu nợ CK theo ngày thu nợ).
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
          'cash', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'cash'), 0),
          'transfer', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'transfer'), 0),
          'debt', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'debt'), 0),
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
          'cash', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'cash'), 0),
          'transfer', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'transfer'), 0),
          'debt', coalesce(sum(o.total) filter (where private.revenue_method(o.id, o.payment_method) = 'debt'), 0),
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

-- Như bản 20261209000001_mot_khai_niem_quay: revenue lấy từ `revenue_json` (TM / CK / Nợ theo `revenue_method`).
create or replace function private.build_daily_summary(d date) returns jsonb
language sql stable as $$
  with r as (select private.day_range(d) rg)
  select jsonb_build_object(
    'date', d,
    'range', jsonb_build_object('from', lower(r.rg), 'to', upper(r.rg)),
    'revenue', (select jsonb_build_object('total', x -> 'total', 'cash', x -> 'cash', 'transfer', x -> 'transfer', 'debt', x -> 'debt')
                  from private.revenue_json(r.rg) x),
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
