-- Bill đơn ship in thêm tên khách, SĐT, địa chỉ ship (sửa 2026-12-13), và luôn in QR chuyển khoản (client quyết định).
-- `print_doc` thêm `ship_name` / `ship_phone` / `ship_address`, CHỈ với đơn ship; đơn khác không có các khóa này
-- (bill đơn tại chỗ / mang về vẫn không lộ khách nợ). Vẫn không gửi hình thức thanh toán.
-- Như bản 20261209000001_mot_khai_niem_quay, chỉ thêm ba khóa trên.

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
    || case when o.dine_type = 'delivery' then jsonb_build_object(
         'ship_name', c.name,
         'ship_phone', nullif(trim(c.phone), ''),
         'ship_address', o.address)
       else '{}'::jsonb end
  from public.orders o
  left join public.customers c on c.id = o.customer_id
  where o.id = p_order
$$;
