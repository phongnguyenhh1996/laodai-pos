-- Món bán chạy: bảng chọn trên tablet xếp món / topping / combo theo số phần bán 30 ngày gần nhất
-- (gộp mọi điểm bán, không tính đơn đã xóa và dòng món đã bỏ). Thứ tự chủ nhập chỉ còn để phân xử khi bằng số.
-- Combo không lưu trên dòng đơn ⇒ một dòng tính là combo khi đúng món chính và đúng bộ topping của combo.
-- Tablet tải cùng danh mục (mở app / chủ đổi cài đặt), nên thẻ không nhảy chỗ giữa lúc đang bán.

create function public.menu_sales()
returns table (item_kind text, item_id uuid, qty bigint)
language sql stable security definer set search_path = public, private as $$
  with lines as (
    select oi.product_id, oi.qty,
           coalesce((select array_agg((t ->> 'id')::uuid order by (t ->> 'id')::uuid)
                       from jsonb_array_elements(oi.toppings_snap) t), '{}') as topping_ids
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.status <> 'deleted'
       and oi.removed_at is null
       and o.created_at >= now() - interval '30 days'
       and (private.is_owner() or private.is_tablet())
  )
  select 'product', l.product_id, sum(l.qty) from lines l group by l.product_id
  union all
  select 'topping', t.id, sum(l.qty) from lines l cross join unnest(l.topping_ids) t(id) group by t.id
  union all
  select 'combo', c.id, sum(l.qty)
    from public.combos c
    join lines l on l.product_id = c.product_id
     and l.topping_ids = coalesce((select array_agg(x order by x) from unnest(c.topping_ids) x), '{}')
   group by c.id
$$;

revoke execute on function public.menu_sales() from public, anon;
grant execute on function public.menu_sales() to authenticated;
