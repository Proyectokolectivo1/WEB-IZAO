-- D-064 · Contra entrega cerrada por WhatsApp: el asesor confirma el abono (o continúa sin abono) en el panel.
--   1. orders.wa_follow_up*: gestión del cliente por WhatsApp.
--   2. confirmar_abono_manual(jsonb): todo en UNA transacción.
--   3. pedidos_por_vencer: `esperando_abono` ya no vence solo.
--   4. cancelar_pedido: acepta `esperando_abono` (motivo obligatorio; libera reserva y canje).
-- Aditiva; reversible con las definiciones de 20261019190721 y 20261127180000 y drop de columnas y función nuevas.

alter table public.orders
  add column wa_follow_up text not null default 'sin_atender'
    check (wa_follow_up in ('sin_atender', 'en_gestion', 'sin_respuesta')),
  add column wa_follow_up_by text,
  add column wa_follow_up_at timestamptz;
comment on column public.orders.wa_follow_up is 'Gestión por WhatsApp de un pedido contra entrega: sin_atender, en_gestion o sin_respuesta.';

-- p = {order_id, actor, abono (entero en unidad menor, 0 = sin abono), referencia?}
-- Marca la confirmación a mano: un pago posterior de un link viejo no se toma como abono (cobro doble).
alter table public.orders add column cod_manual_confirmed_at timestamptz;

create or replace function public.confirmar_abono_manual(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_abono bigint;
  v_actor text;
  v_ref text;
  o record;
  v_r jsonb;
begin
  begin
    v_id := (p->>'order_id')::uuid;
    v_abono := (p->>'abono')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
  end;
  v_actor := nullif(btrim(p->>'actor'), '');
  v_ref := nullif(btrim(p->>'referencia'), '');
  if v_id is null or v_abono is null or v_actor is null or v_abono < 0 then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos');
  end if;

  select id, number, status, payment_method, total_customer, currency_code
    into o from public.orders where id = v_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'pedido_inexistente');
  end if;
  if o.payment_method <> 'cod' or o.status <> 'esperando_abono' then
    return jsonb_build_object('ok', false, 'motivo', 'estado_cambiado', 'status_actual', o.status);
  end if;
  -- El abono nunca cubre todo el pedido: la transportadora exige un recaudo mayor que cero.
  if v_abono >= o.total_customer then
    return jsonb_build_object('ok', false, 'motivo', 'abono_excede_total');
  end if;
  if exists (select 1 from public.payments where order_id = v_id and status = 'approved') then
    return jsonb_build_object('ok', false, 'motivo', 'pago_ya_registrado');
  end if;

  v_r := public.confirmar_stock(v_id);
  if not coalesce((v_r->>'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'motivo', 'sin_stock');
  end if;
  v_r := public.confirmar_canje(v_id);
  if not coalesce((v_r->>'ok')::boolean, false) then
    raise exception 'confirmar_abono_manual: confirmar_canje falló para %', v_id;
  end if;
  if v_r->>'advertencia' = 'limite_superado' then
    insert into public.order_events (order_id, type, payload, actor)
    values (v_id, 'alerta', jsonb_build_object('motivo', 'limite_canje_superado'), v_actor);
  end if;

  update public.orders
     set cod_deposit_amount = v_abono,
         cod_collect_amount = total_customer - v_abono,
         gateway_fee_estimated = 0, -- el abono manual no pasa por pasarela
         cod_manual_confirmed_at = now()
   where id = v_id;

  if v_abono > 0 then
    insert into public.payments (order_id, provider, purpose, amount, currency_code, status, provider_reference, fee_amount)
    values (v_id, 'manual', 'cod_deposit', v_abono, o.currency_code, 'approved', o.number || '-M', 0);
  end if;

  v_r := public.aplicar_transicion_pedido(jsonb_build_object(
    'order_id', v_id,
    'from_status', 'esperando_abono',
    'to_status', 'abono_pagado',
    'actor', v_actor,
    'payload', jsonb_strip_nulls(jsonb_build_object(
      'motivo', case when v_abono = 0 then 'sin_abono' else 'abono_manual' end,
      'abono', v_abono::text,
      'recaudo', (o.total_customer - v_abono)::text,
      'referencia', v_ref)),
    'fechas', jsonb_build_object('paid_at', now())));
  if not coalesce((v_r->>'ok')::boolean, false) then
    raise exception 'confirmar_abono_manual: transición falló para %', v_id;
  end if;

  -- Pedidos anteriores a D-064 pueden tener un link de Wompi aún pagable: queda la alerta.
  if exists (select 1 from public.payments
              where order_id = v_id and purpose = 'cod_deposit' and payment_link_id is not null
                and status in ('created', 'pending')) then
    insert into public.order_events (order_id, type, payload, actor)
    values (v_id, 'alerta', jsonb_build_object('motivo', 'link_wompi_vivo'), v_actor);
  end if;

  return jsonb_build_object('ok', true, 'abono', v_abono::text, 'recaudo', (o.total_customer - v_abono)::text);
end;
$$;
comment on function public.confirmar_abono_manual(jsonb) is 'Confirma a mano un pedido contra entrega (abono >= 0 y < total) y lo pasa a abono_pagado. Solo service_role.';
revoke all on function public.confirmar_abono_manual(jsonb) from public, anon, authenticated;
grant execute on function public.confirmar_abono_manual(jsonb) to service_role;

create or replace function public.pedidos_por_vencer(p_ahora timestamptz default now(), p_limite integer default 500)
returns table (
  order_id uuid,
  number text,
  country_code text,
  payment_method text,
  estado_actual text,
  nuevo_estado text,
  stock_reserved_until timestamptz,
  stock_state text,
  tiene_codigo boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.id, o.number, o.country_code, o.payment_method, o.status, 'expirado'::text,
         o.stock_reserved_until, o.stock_state, o.discount_code_id is not null
    from public.orders o
   where o.stock_reserved_until < p_ahora
     and o.status in ('pendiente_pago', 'pago_rechazado', 'pendiente_manual')
   order by o.stock_reserved_until
   limit greatest(coalesce(p_limite, 500), 1);
$$;
comment on function public.pedidos_por_vencer(timestamptz, integer) is
  'Pedidos con stock_reserved_until vencido en pendiente_pago, pago_rechazado o pendiente_manual (contra entrega no vence, D-064). Solo service_role.';

create or replace function public.cancelar_pedido(p jsonb)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  v_id uuid;
  v_de text;
  v_motivo text;
  v_cuando timestamptz;
  v_t jsonb;
  v_s jsonb;
  v_pais text;
  v_estado text;
  v_recolectado integer;
  v_dev jsonb := '[]'::jsonb;
  v_nodev jsonb := '[]'::jsonb;
  v_unidades integer := 0;
  v_retenido text;
  v_pagos jsonb := '[]'::jsonb;
  v_pagado_en timestamptz;
  v_reembolso jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos', 'detalle', 'forma');
  end if;
  begin
    v_id := (p->>'order_id')::uuid;
    v_cuando := coalesce((p->>'cancelled_at')::timestamptz, now());
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos', 'detalle', 'order_id/cancelled_at');
  end;
  v_de := nullif(btrim(p->>'from_status'), '');
  v_motivo := nullif(btrim(p->>'motivo'), '');
  if v_id is null or v_de is null then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos', 'detalle', 'order_id/from_status');
  end if;
  if v_de not in ('pendiente_manual', 'enviado_transportadora', 'en_preparacion', 'requiere_reembolso', 'error_transportadora',
                  'esperando_abono') then
    return jsonb_build_object('ok', false, 'motivo', 'transicion_invalida', 'from_status', v_de);
  end if;
  -- D-061: cancelar un pedido pagado que nunca llegó a MasterShop es una decisión manual y debe quedar explicada.
  if v_de in ('error_transportadora', 'esperando_abono') and v_motivo is null then
    return jsonb_build_object('ok', false, 'motivo', 'datos_invalidos', 'detalle', 'motivo');
  end if;

  v_t := public.aplicar_transicion_pedido(jsonb_build_object(
    'order_id', v_id,
    'from_status', v_de,
    'to_status', 'cancelado',
    'actor', p->>'actor',
    'payload', case when v_motivo is null then '{}'::jsonb else jsonb_build_object('motivo', v_motivo) end,
    'fechas', jsonb_build_object('cancelled_at', v_cuando)));
  if not coalesce((v_t->>'ok')::boolean, false) then
    return v_t;
  end if;

  v_s := public.liberar_stock(v_id);
  if not coalesce((v_s->>'ok')::boolean, false) then
    raise exception 'cancelar_pedido: liberar_stock falló para %', v_id;
  end if;
  v_estado := v_s->>'estado';

  -- D-064: un pedido contra entrega sin confirmar todavía tiene el código apenas reservado.
  if v_de = 'esperando_abono' then
    perform public.liberar_canje(v_id);
  end if;

  if v_estado = 'confirmed' then
    select o.country_code into v_pais from public.orders o where o.id = v_id;
    select max(s.provider_status_id) into v_recolectado
      from public.shipments s
     where s.order_id = v_id and s.provider_status_id in (5, 6, 8, 10, 11);

    if v_recolectado is not null then
      v_retenido := 'envio_recolectado';
      insert into public.order_events (order_id, type, payload, actor)
      values (v_id, 'stock_retenido',
              jsonb_build_object('motivo', v_retenido, 'provider_status_id', v_recolectado), p->>'actor');
    else
      perform 1
        from public.variant_countries vc
       where vc.country_code = v_pais
         and vc.variant_id in (select oi.variant_id from public.order_items oi where oi.order_id = v_id and oi.variant_id is not null)
       order by vc.variant_id
         for update of vc;

      with l as (
        select oi.variant_id, min(oi.sku) as sku, sum(oi.quantity)::integer as qty
          from public.order_items oi
         where oi.order_id = v_id and oi.variant_id is not null
         group by oi.variant_id
      ), u as (
        update public.variant_countries vc
           set stock = vc.stock + l.qty
          from l
         where vc.variant_id = l.variant_id and vc.country_code = v_pais
        returning l.variant_id, l.sku, l.qty
      )
      select coalesce(jsonb_agg(jsonb_build_object('variant_id', u.variant_id, 'sku', u.sku, 'cantidad', u.qty)
                                order by u.variant_id), '[]'::jsonb),
             coalesce(sum(u.qty), 0)::integer
        into v_dev, v_unidades
        from u;

      select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'sku', l.sku, 'cantidad', l.qty,
                                                   'motivo', case when l.variant_id is null then 'variante_inexistente'
                                                                  else 'sin_fila_en_pais' end)
                                order by l.sku), '[]'::jsonb)
        into v_nodev
        from (select oi.variant_id, min(oi.sku) as sku, sum(oi.quantity)::integer as qty
                from public.order_items oi where oi.order_id = v_id group by oi.variant_id) l
        left join public.variant_countries vc on vc.variant_id = l.variant_id and vc.country_code = v_pais
       where l.variant_id is null or vc.variant_id is null;

      update public.orders set stock_state = 'released', stock_reserved_until = null where id = v_id;
      v_estado := 'released';

      insert into public.order_events (order_id, type, payload, actor)
      values (v_id, 'stock_devuelto', jsonb_build_object('lineas', v_dev, 'no_devueltas', v_nodev), p->>'actor');
    end if;
  end if;

  -- D-061: el dinero cobrado de un pedido que nunca salió queda marcado para reembolso manual (Wompi, Addi o el
  -- medio del pago manual). El reembolso no se hace aquí: lo hace el admin en el proveedor.
  if v_de = 'error_transportadora' then
    select o.paid_at into v_pagado_en from public.orders o where o.id = v_id;
    select coalesce(jsonb_agg(jsonb_build_object(
             'payment_id', py.id,
             'provider', py.provider,
             'purpose', py.purpose,
             'amount', py.amount,
             'currency_code', py.currency_code,
             'provider_reference', py.provider_reference,
             'provider_transaction_id', py.provider_transaction_id) order by py.created_at, py.id), '[]'::jsonb)
      into v_pagos
      from public.payments py
     where py.order_id = v_id and py.status = 'approved';

    if jsonb_array_length(v_pagos) > 0 or v_pagado_en is not null then
      insert into public.order_events (order_id, type, payload, actor)
      values (v_id, 'alerta',
              jsonb_build_object('motivo', 'reembolso_manual_pendiente',
                                 'desde', v_de,
                                 'motivo_cancelacion', v_motivo,
                                 'pagos', v_pagos,
                                 'pago_fuera_de_pasarela', jsonb_array_length(v_pagos) = 0),
              p->>'actor');
      v_reembolso := jsonb_build_object('reembolso_pendiente', true, 'pagos_a_reembolsar', v_pagos);
    else
      v_reembolso := jsonb_build_object('reembolso_pendiente', false, 'pagos_a_reembolsar', '[]'::jsonb);
    end if;
  end if;

  return v_t || jsonb_build_object(
    'stock_estado', v_estado,
    'stock_liberado', (v_s->>'estado') = 'released' and not coalesce((v_s->>'repetido')::boolean, false),
    'stock_devuelto', v_unidades > 0,
    'unidades_devueltas', v_unidades,
    'stock_retenido', v_retenido) || v_reembolso;
end;
$function$;

revoke all on function public.cancelar_pedido(jsonb) from public, anon, authenticated;
grant execute on function public.cancelar_pedido(jsonb) to service_role;
