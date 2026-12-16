-- D-070: el panel corrige un pedido antes de que llegue a MasterShop.
--   · Dirección y contacto: pedidos en esperando_abono, pendiente_manual o error_transportadora.
--   · Productos (solo contra entrega): esperando_abono o error_transportadora. El servidor recalcula los totales con
--     @izao/core/pricing; aquí se revalidan las sumas, se mueve el stock y se guarda todo en una sola transacción.
-- Nunca si ya existe el pedido en la transportadora (shipments.provider_order_id): habría que cancelarlo allá primero.

create or replace function public.editar_pedido_panel(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_actor text;
  v_motivo text;
  v_items jsonb;
  v_t jsonb;
  v_dir jsonb;
  o record;
  v_antes jsonb;
  v_sub bigint;
  v_desc bigint;
  v_total bigint;
  v_abono bigint;
  v_recaudo bigint;
  v_costo bigint;
  v_falt jsonb;
  v_rech jsonb;
  v_cambios text[] := '{}';
begin
  begin
    v_id := (p->>'order_id')::uuid;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
  end;
  v_actor := nullif(btrim(p->>'actor'), '');
  v_motivo := nullif(btrim(p->>'motivo'), '');
  v_items := p->'items';
  v_t := p->'totales';
  v_dir := p->'direccion';
  if v_id is null or v_actor is null or v_motivo is null
     or (v_items is null and v_dir is null)
     or (v_items is not null and (jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 or v_t is null)) then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
  end if;

  select * into o from public.orders where id = v_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'pedido_inexistente');
  end if;
  -- Control optimista: el formulario se armó con esta versión del pedido.
  if p ? 'updated_at' and o.updated_at is distinct from (p->>'updated_at')::timestamptz then
    return jsonb_build_object('ok', false, 'motivo', 'pedido_modificado');
  end if;
  if o.status not in ('esperando_abono', 'pendiente_manual', 'error_transportadora') then
    return jsonb_build_object('ok', false, 'motivo', 'estado_no_editable', 'status_actual', o.status);
  end if;
  if exists (select 1 from public.shipments s where s.order_id = v_id and s.provider_order_id is not null) then
    return jsonb_build_object('ok', false, 'motivo', 'ya_en_transportadora');
  end if;

  begin
    -- ── Dirección y contacto ───────────────────────────────────────────────────────────────────
    if v_dir is not null then
      if coalesce(btrim(v_dir->>'contact_first_name'), '') = '' or coalesce(btrim(v_dir->>'contact_phone_e164'), '') = ''
         or coalesce(btrim(v_dir->>'shipping_address1'), '') = '' or (v_dir->>'shipping_region_id') is null
         or (v_dir->>'shipping_city_id') is null or coalesce(btrim(v_dir->>'shipping_city_name'), '') = '' then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;
      update public.orders set
        contact_first_name = btrim(v_dir->>'contact_first_name'),
        contact_last_name = coalesce(btrim(v_dir->>'contact_last_name'), ''),
        contact_phone_e164 = btrim(v_dir->>'contact_phone_e164'),
        contact_email = nullif(btrim(v_dir->>'contact_email'), ''),
        shipping_region_id = (v_dir->>'shipping_region_id')::uuid,
        shipping_city_id = (v_dir->>'shipping_city_id')::uuid,
        shipping_region_name = btrim(v_dir->>'shipping_region_name'),
        shipping_city_name = btrim(v_dir->>'shipping_city_name'),
        shipping_district = nullif(btrim(v_dir->>'shipping_district'), ''),
        shipping_address1 = btrim(v_dir->>'shipping_address1'),
        shipping_address2 = nullif(btrim(v_dir->>'shipping_address2'), ''),
        shipping_notes = nullif(btrim(v_dir->>'shipping_notes'), '')
      where id = v_id;
      v_cambios := array_append(v_cambios, 'direccion');
    end if;

    -- ── Productos ──────────────────────────────────────────────────────────────────────────────
    if v_items is not null then
      if o.payment_method <> 'cod' or o.status not in ('esperando_abono', 'error_transportadora') then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'productos_no_editables');
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;
      if o.stock_state not in ('reserved', 'confirmed') then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'stock_no_editable', 'stock_state', o.stock_state);
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;

      select coalesce(jsonb_agg(jsonb_build_object('sku', i.sku, 'nombre', i.name_snapshot, 'cantidad', i.quantity,
                                                   'precio', i.unit_price::text) order by i.sku), '[]'::jsonb)
        into v_antes from public.order_items i where i.order_id = v_id;

      -- Bloqueo de todas las variantes (viejas y nuevas), siempre en el mismo orden.
      perform 1 from public.variant_countries vc
       where vc.country_code = o.country_code
         and vc.variant_id in (
           select oi.variant_id from public.order_items oi where oi.order_id = v_id and oi.variant_id is not null
           union
           select (x->>'variant_id')::uuid from jsonb_array_elements(v_items) x)
       order by vc.variant_id
       for update of vc;

      -- Devolver lo del pedido anterior: la reserva, o el stock ya descontado.
      if o.stock_state = 'reserved' then
        update public.variant_countries vc set stock_reserved = vc.stock_reserved - l.qty
          from (select oi.variant_id, sum(oi.quantity)::int as qty from public.order_items oi
                 where oi.order_id = v_id and oi.variant_id is not null group by oi.variant_id) l
         where vc.variant_id = l.variant_id and vc.country_code = o.country_code;
      else
        update public.variant_countries vc set stock = vc.stock + l.qty
          from (select oi.variant_id, sum(oi.quantity)::int as qty from public.order_items oi
                 where oi.order_id = v_id and oi.variant_id is not null group by oi.variant_id) l
         where vc.variant_id = l.variant_id and vc.country_code = o.country_code;
      end if;

      delete from public.order_items where order_id = v_id;
      insert into public.order_items (
        order_id, product_id, variant_id, sku, name_snapshot, variant_label, quantity, unit_price, unit_compare_at,
        unit_cost, line_discount, weight_kg, mastershop_product_id, mastershop_variant_id)
      select v_id, x.product_id, x.variant_id, x.sku, x.name_snapshot, x.variant_label, x.quantity, x.unit_price,
             x.unit_compare_at, x.unit_cost, coalesce(x.line_discount, 0), x.weight_kg, x.mastershop_product_id,
             x.mastershop_variant_id
        from jsonb_populate_recordset(null::public.order_items, v_items) x;

      if exists (select 1 from public.order_items where order_id = v_id and (quantity < 1 or variant_id is null)) then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;

      -- Disponibilidad de lo nuevo (después de devolver lo anterior).
      select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'sku', l.sku, 'solicitado', l.qty,
               'disponible', greatest(coalesce(vc.stock - vc.stock_reserved, 0), 0))), '[]'::jsonb)
        into v_falt
        from (select oi.variant_id, min(oi.sku) as sku, sum(oi.quantity)::int as qty
                from public.order_items oi where oi.order_id = v_id group by oi.variant_id) l
        left join public.variant_countries vc on vc.variant_id = l.variant_id and vc.country_code = o.country_code
       where vc.variant_id is null or not vc.is_active or vc.stock - vc.stock_reserved < l.qty;
      if jsonb_array_length(v_falt) > 0 then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'sin_stock', 'faltantes', v_falt);
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;

      if o.stock_state = 'reserved' then
        update public.variant_countries vc set stock_reserved = vc.stock_reserved + l.qty
          from (select oi.variant_id, sum(oi.quantity)::int as qty from public.order_items oi
                 where oi.order_id = v_id group by oi.variant_id) l
         where vc.variant_id = l.variant_id and vc.country_code = o.country_code;
      else
        update public.variant_countries vc set stock = vc.stock - l.qty
          from (select oi.variant_id, sum(oi.quantity)::int as qty from public.order_items oi
                 where oi.order_id = v_id group by oi.variant_id) l
         where vc.variant_id = l.variant_id and vc.country_code = o.country_code;
      end if;

      -- Totales: los calcula el servidor con el motor de precios; aquí se revalida la aritmética.
      v_total := (v_t->>'total_customer')::bigint;
      v_abono := (v_t->>'cod_deposit_amount')::bigint;
      v_recaudo := (v_t->>'cod_collect_amount')::bigint;
      v_costo := coalesce((v_t->>'product_cost_total')::bigint, 0);
      select sum(i.unit_price * i.quantity), sum(i.line_discount) into v_sub, v_desc
        from public.order_items i where i.order_id = v_id;
      if v_sub is distinct from (v_t->>'subtotal')::bigint
         or v_desc is distinct from (v_t->>'discount_amount')::bigint
         or v_total is distinct from v_sub - v_desc
         or v_abono < 0 or v_recaudo <= 0 or v_recaudo is distinct from v_total - v_abono then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'totales_inconsistentes');
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;
      -- Con el abono ya registrado (error_transportadora) no se toca: solo cambia lo que se cobra al entregar.
      if o.status = 'error_transportadora' and v_abono is distinct from o.cod_deposit_amount then
        v_rech := jsonb_build_object('ok', false, 'motivo', 'abono_cambiado');
        raise exception 'rechazo' using errcode = 'IZ001';
      end if;

      update public.orders set
        subtotal = v_sub,
        discount_amount = v_desc,
        total_customer = v_total,
        cod_deposit_amount = v_abono,
        cod_collect_amount = v_recaudo,
        product_cost_total = v_costo
      where id = v_id;
      update public.discount_redemptions set amount = v_desc
       where order_id = v_id and status in ('reserved', 'confirmed');
      v_cambios := array_append(v_cambios, 'productos');

      insert into public.order_events (order_id, type, payload, actor)
      values (v_id, 'pedido_editado', jsonb_build_object(
        'motivo', v_motivo, 'cambios', to_jsonb(v_cambios),
        'antes', jsonb_build_object('items', v_antes, 'total', o.total_customer::text, 'recaudo', o.cod_collect_amount::text),
        'despues', jsonb_build_object('total', v_total::text, 'recaudo', v_recaudo::text)), v_actor);
    else
      insert into public.order_events (order_id, type, payload, actor)
      values (v_id, 'pedido_editado', jsonb_build_object('motivo', v_motivo, 'cambios', to_jsonb(v_cambios)), v_actor);
    end if;
  exception when sqlstate 'IZ001' then
    return v_rech;
  end;

  return jsonb_build_object('ok', true, 'estado', 'editado', 'cambios', to_jsonb(v_cambios));
end;
$$;

comment on function public.editar_pedido_panel(jsonb) is
  'D-070: corrige dirección/contacto y, en contra entrega, los productos de un pedido que aún no está en la transportadora. Atómica; mueve el stock (reservado o descontado). Solo service_role.';

revoke execute on function public.editar_pedido_panel(jsonb) from public, anon, authenticated;
grant execute on function public.editar_pedido_panel(jsonb) to service_role;
