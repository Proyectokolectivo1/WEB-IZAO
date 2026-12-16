-- D-072 · Despacho interno: los pedidos a ciudades que entrega el equipo propio (Medellín y su área metropolitana)
-- no se crean en MasterShop. `carrier.create` los pasa a `despacho_interno` y el panel los marca entregados.
--
-- 1. Nuevo estado `despacho_interno` en `orders.status`.
-- 2. `country_settings.internal_dispatch_city_ids`: ciudades del país que se despachan internamente (editable en el
--    panel). Valor inicial para Colombia: el Valle de Aburrá por código DANE.
-- 3. Funciones que listan estados: cancelar (devuelve el stock), métricas y más vendidos cuentan `despacho_interno`
--    como un pedido pagado y despachado. Se ajusta el cuerpo vigente de cada función y se verifica el cambio.

alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in (
  'pendiente_pago','pago_rechazado','expirado','esperando_abono','abandonado','pendiente_manual',
  'pagado','abono_pagado','error_transportadora','enviado_transportadora','en_preparacion',
  'en_transito','entregado','devuelto','cancelado','reclamacion','requiere_reembolso','despacho_interno'));

alter table public.country_settings
  add column if not exists internal_dispatch_city_ids uuid[] not null default '{}';

comment on column public.country_settings.internal_dispatch_city_ids is
  'D-072: ciudades (cities.id) que despacha el equipo propio; sus pedidos pasan a despacho_interno y no van a MasterShop.';

update public.country_settings cs
   set internal_dispatch_city_ids = coalesce((
     select array_agg(c.id order by c.code)
       from public.cities c
       join public.regions r on r.id = c.region_id
      where r.country_code = 'CO'
        and c.code in ('05001','05088','05360','05266','05631','05380','05129','05212','05308','05079')), '{}')
 where cs.country_code = 'CO' and cs.internal_dispatch_city_ids = '{}';

create or replace function public.metricas_estados_pagados()
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select array['pagado', 'abono_pagado', 'error_transportadora', 'despacho_interno', 'enviado_transportadora',
               'en_preparacion', 'en_transito', 'entregado', 'devuelto', 'reclamacion']::text[]
$$;

do $$
declare
  d text;
  antes text;
begin
  -- cancelar_pedido: se puede cancelar un despacho interno (con motivo); liberar_stock devuelve lo descontado.
  d := pg_get_functiondef('public.cancelar_pedido(jsonb)'::regprocedure);
  antes := d;
  d := replace(d, $r$if v_de not in ('pendiente_manual', 'enviado_transportadora', 'en_preparacion', 'requiere_reembolso', 'error_transportadora',
                  'esperando_abono', 'expirado') then$r$,
                  $r$if v_de not in ('pendiente_manual', 'enviado_transportadora', 'en_preparacion', 'requiere_reembolso', 'error_transportadora',
                  'esperando_abono', 'expirado', 'despacho_interno') then$r$);
  d := replace(d, $r$if v_de in ('error_transportadora', 'esperando_abono', 'expirado') and v_motivo is null then$r$,
                  $r$if v_de in ('error_transportadora', 'esperando_abono', 'expirado', 'despacho_interno') and v_motivo is null then$r$);
  if d = antes or position('despacho_interno' in d) = 0 then
    raise exception 'cancelar_pedido no tiene el cuerpo esperado';
  end if;
  execute d;

  -- Ingresos del ranking: un despacho interno pagado en línea ya es venta (como enviado a transportadora).
  d := pg_get_functiondef('public.metricas_top_agrupado'::regproc);
  antes := d;
  d := replace(d, $r$when o.status in ('enviado_transportadora', 'en_preparacion', 'en_transito', 'entregado', 'devuelto',$r$,
                  $r$when o.status in ('despacho_interno', 'enviado_transportadora', 'en_preparacion', 'en_transito', 'entregado', 'devuelto',$r$);
  if d = antes then
    raise exception 'metricas_top_agrupado no tiene el cuerpo esperado';
  end if;
  execute d;

  -- Más vendidos del catálogo.
  d := pg_get_functiondef('public.refresh_catalog_listing(uuid)'::regprocedure);
  antes := d;
  d := replace(d, $r$and o.status in ('pagado','abono_pagado','error_transportadora','enviado_transportadora',$r$,
                  $r$and o.status in ('pagado','abono_pagado','error_transportadora','despacho_interno','enviado_transportadora',$r$);
  if d = antes then
    raise exception 'refresh_catalog_listing no tiene el cuerpo esperado';
  end if;
  execute d;
end $$;
