-- Sổ nợ quản lý khách (docs/plans/so-no-khach-hang.md, SPEC mục 7 màn chủ số 5): chủ sửa khách, ẩn khách, xem đơn đã mua.
-- • `customers.hidden_at`: khách ẩn. Chỉ ẩn được khi dư nợ = 0; có đơn mới / phát sinh nợ thì trigger trên `orders` tự hiện lại.
-- • Deploy migration trước, frontend sau (frontend đọc cột mới).

alter table public.customers add column hidden_at timestamptz;

-- ---------------------------------------------------------------- chủ sửa khách

-- Ghi đè cả 4 ô (không có default: quên gửi một ô thì báo lỗi, không lặng lẽ xóa). Giới hạn độ dài như lúc tạo khách.
create function public.owner_update_customer(
  p_customer uuid, p_name text, p_description text, p_phone text, p_address text
) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  v_before jsonb;
  v_after jsonb;
begin
  perform private.require_owner();
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Khách cần tên' using errcode = '22023'; end if;
  select to_jsonb(c) into v_before from public.customers c where id = p_customer for no key update;
  if not found then raise exception 'Không có khách' using errcode = 'P0002'; end if;

  update public.customers c set
    name = left(trim(p_name), 60),
    description = left(nullif(trim(p_description), ''), 80),
    phone = left(nullif(trim(p_phone), ''), 20),
    address = left(nullif(trim(p_address), ''), 200)
  where id = p_customer
  returning to_jsonb(c) into v_after;

  if v_after is distinct from v_before then
    perform private.audit('customer_update', 'customer', p_customer, v_before, v_after, now(), 'owner', null, null);
  end if;
  return v_after;
end $$;

-- ---------------------------------------------------------------- ẩn / hiện lại

-- Khóa dòng khách TRƯỚC khi tính dư nợ; trigger `unhide_customer` khóa cùng kiểu. Nhờ vậy ẩn khách và ghi nợ
-- cùng lúc luôn xếp hàng: hoặc lệnh ẩn thấy khoản nợ mới và từ chối, hoặc đơn thấy khách đã ẩn và hiện lại.
create function public.owner_set_customer_hidden(p_customer uuid, p_hidden boolean) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  c public.customers;
  v_after jsonb;
begin
  perform private.require_owner();
  if p_hidden is null then raise exception 'Thiếu trạng thái ẩn' using errcode = '22023'; end if;
  select * into c from public.customers where id = p_customer for no key update;
  if not found then raise exception 'Không có khách' using errcode = 'P0002'; end if;
  if (c.hidden_at is not null) = p_hidden then return to_jsonb(c); end if;
  if p_hidden and private.customer_balance(p_customer) <> 0 then
    raise exception 'Chỉ ẩn được khách có dư nợ bằng 0' using errcode = '22023';
  end if;

  update public.customers x set hidden_at = case when p_hidden then now() end
   where id = p_customer returning to_jsonb(x) into v_after;
  perform private.audit(case when p_hidden then 'customer_hide' else 'customer_unhide' end, 'customer', p_customer,
                        to_jsonb(c), v_after, now(), 'owner', null, null);
  return v_after;
end $$;

-- Tự hiện lại ở tầng bảng để mọi đường ghi đơn (sync_push, chủ sửa đơn, chuyển nợ) đều đúng.
-- Chỉ ba trường hợp: đơn vừa gắn khách; đơn vừa thành ghi nợ; đơn ghi nợ đổi tổng tiền. Sửa thứ khác ⇒ khách vẫn ẩn.
create function private.unhide_customer() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare
  c public.customers;
  v_after jsonb;
  v_owner boolean := private.is_owner();
begin
  if new.customer_id is null then return null; end if;
  if tg_op = 'UPDATE'
     and new.customer_id is not distinct from old.customer_id
     and not (new.payment_method is not distinct from 'debt'
              and (old.payment_method is distinct from 'debt' or new.total <> old.total)) then
    return null;
  end if;

  -- Luôn khóa, kể cả khi đang thấy khách chưa ẩn: lệnh ẩn có thể đang chạy dở ở phiên khác.
  select * into c from public.customers where id = new.customer_id for no key update;
  if c.hidden_at is null then return null; end if;

  update public.customers x set hidden_at = null where id = c.id returning to_jsonb(x) into v_after;
  perform private.audit('customer_unhide', 'customer', c.id, to_jsonb(c), v_after, now(),
                        case when v_owner then 'owner' else 'staff' end,
                        case when v_owner then new.paid_shift_id
                             else coalesce(private.current_shift_id(new.tablet_profile_id), new.opened_shift_id) end,
                        new.tablet_profile_id);
  return null;
end $$;

create trigger unhide_customer after insert or update of customer_id, payment_method, total on public.orders
  for each row execute function private.unhide_customer();

-- ---------------------------------------------------------------- đơn đã mua

-- Tính ở server để không bị giới hạn số dòng tải về. `total` đã gồm phí ship. Gồm khách đã gộp vào, như dư nợ.
create function public.owner_customer_stats(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_owner();
  return (
    with recursive tree as (
      select id from public.customers where id = p_customer
      union
      select c.id from public.customers c join tree t on c.merged_into_id = t.id
    )
    select jsonb_build_object('orders', count(*), 'total', coalesce(sum(o.total), 0), 'last_paid_at', max(o.paid_at))
      from public.orders o
     where o.status = 'paid' and o.customer_id in (select id from tree));
end $$;

revoke execute on function public.owner_update_customer(uuid, text, text, text, text),
  public.owner_set_customer_hidden(uuid, boolean), public.owner_customer_stats(uuid) from public, anon;
grant execute on function public.owner_update_customer(uuid, text, text, text, text),
  public.owner_set_customer_hidden(uuid, boolean), public.owner_customer_stats(uuid) to authenticated;
