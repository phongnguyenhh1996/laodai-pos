-- Bill chỉ in QR chuyển khoản khi đơn thanh toán bằng chuyển khoản (sửa 2026-12-06).
-- `print_doc` thêm cờ `transfer` (true / false), vẫn KHÔNG gửi hình thức thanh toán dạng chữ: bill không in TM / CK / Nợ.
-- Như bản 20261121000001_ship_fee, chỉ thêm `transfer`.

create or replace function private.print_doc(p_order uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'order_id', o.id,
    'code', o.code,
    'status', o.status,
    'dine_type', o.dine_type,
    'label', o.label,
    'table_no', o.table_no,
    'point_name', p.name,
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
  from public.orders o join public.points p on p.id = o.point_id
  where o.id = p_order
$$;
