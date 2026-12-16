-- D-074: interruptor de visibilidad de la tienda por país. Apagado, el país desaparece del selector de sede, del pie,
-- del sitemap, de robots y de los hreflang, y sus rutas llevan a Colombia. Colombia (país por defecto) siempre visible.
alter table public.country_settings
  add column if not exists storefront_visible boolean not null default true;

comment on column public.country_settings.storefront_visible is
  'D-074: la tienda del país se muestra al cliente. Colombia no se puede ocultar (país por defecto).';

alter table public.country_settings
  drop constraint if exists country_settings_co_visible;
alter table public.country_settings
  add constraint country_settings_co_visible check (country_code <> 'CO' or storefront_visible);

-- Pedido del dueño (2026-12-16): Ecuador queda oculto hasta que esté listo.
update public.country_settings set storefront_visible = false where country_code = 'EC';
