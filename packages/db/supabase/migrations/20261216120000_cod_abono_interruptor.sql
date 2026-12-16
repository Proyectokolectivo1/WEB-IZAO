-- Interruptor del abono de contra entrega por país y texto opcional del botón del checkout.
-- cod_deposit_required = false: el pedido contra entrega no pide abono (abono 0, recaudo = total) y el worker lo
-- confirma solo y lo envía a MasterShop, sin esperar al asesor (D-069).
alter table public.country_settings
  add column if not exists cod_deposit_required boolean not null default true,
  add column if not exists cod_checkout_button_label text
    check (cod_checkout_button_label is null or char_length(btrim(cod_checkout_button_label)) between 1 and 60);

comment on column public.country_settings.cod_deposit_required is
  'Contra entrega: true = un asesor acuerda el abono por WhatsApp (D-064); false = sin abono, el pedido pasa directo a la transportadora (D-069).';
comment on column public.country_settings.cod_checkout_button_label is
  'Texto del botón del checkout con contra entrega; null = texto por defecto según haya o no abono.';
