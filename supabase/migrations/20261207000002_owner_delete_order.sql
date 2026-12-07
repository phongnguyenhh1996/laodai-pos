-- Chủ xóa đơn từ màn chi tiết đơn (chế độ chủ). Trước đây chỉ nhân viên xóa được đơn đang mở qua sync_push.
-- Không xóa cứng (ADR 0003): status = deleted + lý do. Chủ xóa được đơn ở mọi trạng thái trừ đã xóa;
-- đơn đã thanh toán thuộc ca đã đóng ⇒ tính lại đối soát như owner_edit_order; thông tin thanh toán chỉ còn trong nhật ký. Báo Telegram (order_deleted, actor = owner).

create function public.owner_delete_order(p_order uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare
  o public.orders;
  v_before jsonb;
  v_after jsonb;
  v_shifts uuid[];
  v_rec_before jsonb := '{}';
  v_rec_after jsonb := '{}';
  sid uuid;
begin
  perform private.require_owner();
  if coalesce(p_reason, '') not in ('mistake', 'customer_left', 'customer_changed', 'other') then
    raise exception 'Lý do xóa không hợp lệ' using errcode = '22023';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Không có đơn' using errcode = 'P0002'; end if;
  if o.status = 'deleted' then raise exception 'Đơn đã xóa rồi' using errcode = '22023'; end if;

  v_before := private.order_json(o.id);
  v_shifts := array(select distinct x from unnest(array[o.opened_shift_id, o.paid_shift_id]) x
                     where exists (select 1 from public.shifts where id = x and status = 'closed'));
  foreach sid in array v_shifts loop
    v_rec_before := v_rec_before || jsonb_build_object(sid::text, private.reconcile_shift(sid));
  end loop;

  -- Ràng buộc orders: chỉ đơn paid mới có thông tin thanh toán ⇒ bỏ đi khi xóa (bản trước nằm trong audit_log.before).
  update public.orders set
    status = 'deleted', deleted_at = now(), delete_reason = p_reason,
    payment_method = null, paid_shift_id = null, paid_at = null, cash_given = null,
    customer_id = case when o.dine_type = 'delivery' then o.customer_id end
  where id = o.id;
  v_after := private.order_json(o.id);
  perform private.audit('order_delete', 'order', o.id, v_before, v_after, now(), 'owner',
                        coalesce(o.paid_shift_id, o.opened_shift_id), o.tablet_profile_id, p_reason);

  foreach sid in array v_shifts loop
    perform private.mark_recalculated(sid);
    v_rec_after := v_rec_after || jsonb_build_object(sid::text, private.reconcile_shift(sid));
  end loop;

  perform private.notify('order_deleted', private.shift_ctx(coalesce(o.paid_shift_id, o.opened_shift_id)) || jsonb_build_object(
    'order', v_before, 'reason', p_reason, 'was_served', o.served_at is not null or o.status in ('served', 'paid'),
    'actor', 'owner', 'was_paid', o.status = 'paid',
    'recalculated', case when cardinality(v_shifts) > 0 then
      jsonb_build_object('before', v_rec_before, 'after', v_rec_after) end));

  return v_after;
end $$;

revoke execute on function public.owner_delete_order(uuid, text) from public, anon;
grant execute on function public.owner_delete_order(uuid, text) to authenticated;
