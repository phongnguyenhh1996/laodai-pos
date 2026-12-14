-- Số phần đã bán (2026-12-14): hiện cạnh số đơn đã thu, vd "50 đơn đã thu (120 phần)".
-- Một phần = 1 suất món có định mức hộp hoặc dĩa (`boxes_takeaway`, `boxes_dinein`, `plates_dinein`);
-- món thêm, nước (chỉ có lon), topping không tính. Combo tính theo món gốc (dòng đơn trỏ món gốc).
-- Tính theo định mức HIỆN TẠI của món (dòng đơn không chụp định mức). Chỉ đọc, không đổi dữ liệu.
-- `revenue_json` như bản 20261209000001_mot_khai_niem_quay, chỉ thêm `portions`.
-- Không đụng `reconcile_shift` (công thức đối soát, bộ dữ liệu ghim kết quả): số phần của ca là RPC riêng `owner_shift_portions`.

create function private.order_portions(p_orders uuid[]) returns int
language sql stable as $$
  select coalesce(sum(i.qty), 0)::int
  from public.order_items i join public.products p on p.id = i.product_id
  where i.order_id = any (p_orders) and i.removed_at is null
    and (p.boxes_takeaway > 0 or p.boxes_dinein > 0 or p.plates_dinein > 0)
$$;

create or replace function private.revenue_json(r tstzrange, p_profile uuid default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'total', coalesce(sum(total), 0),
    'cash', coalesce(sum(total) filter (where payment_method = 'cash'), 0),
    'transfer', coalesce(sum(total) filter (where payment_method = 'transfer'), 0),
    'debt', coalesce(sum(total) filter (where payment_method = 'debt'), 0),
    'ship_fee', coalesce(sum(ship_fee), 0),
    'ship', private.ship_stats(coalesce(array_agg(o), '{}')),
    'orders', count(*),
    'portions', private.order_portions(coalesce(array_agg(o.id), '{}')))
  from public.orders o
  where status = 'paid' and paid_at <@ r and (p_profile is null or tablet_profile_id = p_profile)
$$;

create function public.owner_shift_portions(p_shift uuid) returns int
language plpgsql stable security definer set search_path = public, private as $$
begin
  if not private.is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return private.order_portions(array(select id from public.orders where status = 'paid' and paid_shift_id = p_shift));
end $$;

revoke execute on function public.owner_shift_portions(uuid) from public, anon;
grant execute on function public.owner_shift_portions(uuid) to authenticated;
