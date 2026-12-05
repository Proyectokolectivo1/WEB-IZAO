-- Pruebas pgtap · D-064: contra entrega cerrada por WhatsApp (confirmar_abono_manual, vencimiento y cancelacion).
begin;
set local search_path = public, extensions;
select plan(1);

insert into public.currencies (code, exponent, symbol, format_pattern) values ('COP', 0, '$', '$ #.##0') on conflict do nothing;
insert into public.countries (code, name, currency_code, locale, timezone, phone_prefix)
  values ('CO', 'Colombia', 'COP', 'es-CO', 'America/Bogota', '+57') on conflict do nothing;
insert into public.products (id, name, slug, status) values ('c6400000-0000-0000-0000-000000000001', 'P', 'p-d064', 'active');
insert into public.product_variants (id, product_id, sku, is_default) values ('c6410000-0000-0000-0000-000000000001', 'c6400000-0000-0000-0000-000000000001', 'D064', true);
insert into public.variant_countries (variant_id, country_code, price, stock) values ('c6410000-0000-0000-0000-000000000001', 'CO', 100000, 10);

insert into public.orders (id, number, country_code, currency_code, contact_first_name, contact_last_name, contact_phone_e164,
  payment_method, status, subtotal, total_customer, cod_deposit_amount, cod_collect_amount, gateway_fee_estimated, stock_reserved_until)
select ('c6460000-0000-0000-0000-00000000000' || n)::uuid, 'D064-' || n, 'CO', 'COP', 'A', 'B', '+573005550000',
  'cod', 'esperando_abono', 100000, 100000, 10000, 90000, 500, now() - interval '1 hour'
from generate_series(1, 4) n;
insert into public.order_items (order_id, product_id, variant_id, sku, name_snapshot, quantity, unit_price)
select ('c6460000-0000-0000-0000-00000000000' || n)::uuid, 'c6400000-0000-0000-0000-000000000001', 'c6410000-0000-0000-0000-000000000001', 'D064', 'P', 1, 100000
from generate_series(1, 4) n;
select public.reservar_stock(('c6460000-0000-0000-0000-00000000000' || n)::uuid) from generate_series(1, 4) n;

do $$
declare r jsonb; o record;
  a text := 'c6460000-0000-0000-0000-000000000001';
  b text := 'c6460000-0000-0000-0000-000000000002';
  c text := 'c6460000-0000-0000-0000-000000000003';
begin
  assert (select count(*) from public.pedidos_por_vencer(now() + interval '30 days')) = 0, 'contra entrega no vence';

  r := public.confirmar_abono_manual(jsonb_build_object('order_id', a, 'actor', 'admin:x', 'abono', '100000'));
  assert r->>'motivo' = 'abono_excede_total', r::text;
  r := public.confirmar_abono_manual(jsonb_build_object('order_id', a, 'actor', 'admin:x', 'abono', '-1'));
  assert r->>'motivo' = 'datos_invalidos', r::text;

  insert into public.payments (order_id, provider, purpose, amount, currency_code, status, provider_reference, payment_link_id)
    values (a::uuid, 'wompi', 'cod_deposit', 10000, 'COP', 'pending', 'D064-1-A1', 'l1'),
           ('c6460000-0000-0000-0000-000000000004', 'wompi', 'cod_deposit', 10000, 'COP', 'approved', 'D064-4-A1', 'l4');
  r := public.confirmar_abono_manual(jsonb_build_object('order_id', 'c6460000-0000-0000-0000-000000000004', 'actor', 'admin:x', 'abono', '0'));
  assert r->>'motivo' = 'pago_ya_registrado', r::text;

  r := public.confirmar_abono_manual(jsonb_build_object('order_id', a, 'actor', 'admin:x', 'abono', '25000', 'referencia', 'Nequi'));
  assert (r->>'ok')::boolean and r->>'recaudo' = '75000', r::text;
  select * into o from public.orders where id = a::uuid;
  assert o.status = 'abono_pagado' and o.cod_deposit_amount = 25000 and o.cod_collect_amount = 75000
     and o.stock_state = 'confirmed' and o.paid_at is not null and o.gateway_fee_estimated = 0 and o.cod_manual_confirmed_at is not null, 'A';
  assert exists (select 1 from public.order_events where order_id = a::uuid and payload->>'motivo' = 'link_wompi_vivo'), 'alerta link';
  assert (select count(*) from public.payments where order_id = a::uuid and provider = 'manual' and amount = 25000 and status = 'approved' and fee_amount = 0) = 1, 'pago A';
  r := public.confirmar_abono_manual(jsonb_build_object('order_id', a, 'actor', 'admin:x', 'abono', '25000'));
  assert r->>'motivo' = 'estado_cambiado', 'doble clic: ' || r::text;

  r := public.confirmar_abono_manual(jsonb_build_object('order_id', b, 'actor', 'admin:x', 'abono', '0'));
  assert (r->>'ok')::boolean and r->>'recaudo' = '100000', r::text;
  assert (select count(*) from public.payments where order_id = b::uuid) = 0, 'sin abono no crea pago';

  r := public.cancelar_pedido(jsonb_build_object('order_id', c, 'from_status', 'esperando_abono', 'actor', 'admin:x'));
  assert r->>'detalle' = 'motivo', r::text;
  r := public.cancelar_pedido(jsonb_build_object('order_id', c, 'from_status', 'esperando_abono', 'actor', 'admin:x', 'motivo', 'no responde'));
  assert (r->>'ok')::boolean and r->>'stock_estado' = 'released', r::text;
  assert (select stock = 8 and stock_reserved = 1 from public.variant_countries where variant_id = 'c6410000-0000-0000-0000-000000000001'), 'stock';

  assert not has_function_privilege('anon', 'public.confirmar_abono_manual(jsonb)', 'execute')
     and not has_function_privilege('authenticated', 'public.confirmar_abono_manual(jsonb)', 'execute'), 'privilegios';
end $$;
select pass('abono parcial y cero, rechazos, doble clic, sin vencimiento, cancelacion y privilegios');
select * from finish();
rollback;
