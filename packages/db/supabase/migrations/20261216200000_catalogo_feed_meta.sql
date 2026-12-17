-- D-077: feed de productos para el catálogo de Meta. Una fila por variante activa de un producto visible en el país,
-- con lo que el feed necesita (id, grupo, nombre, presentación, descripción, precio, stock e imágenes). Solo service_role.
create or replace function public.catalog_feed(p_country text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', v.id,
           'product_id', cl.product_id,
           'sku', v.sku,
           'slug', cl.slug,
           'name', cl.name,
           'variant_count', cl.variant_count,
           'size', (select string_agg(ov.value, ' / ' order by ov.sort_order, ov.value)
                      from public.product_option_values ov where ov.id = any(v.option_value_ids)),
           'description', coalesce(nullif(p.seo_description, ''), nullif(p.short_description, ''), p.description_html),
           'price', vc.price,
           'compare_at_price', case when vc.compare_at_price > vc.price then vc.compare_at_price end,
           'in_stock', vc.stock - vc.stock_reserved > 0,
           'image', case when m.id is not null then public.media_json(m) end,
           'img_primary', cl.img_primary)
         order by cl.slug, v.is_default desc, v.sort_order, v.sku), '[]'::jsonb)
    from public.catalog_listing cl
    join public.products p on p.id = cl.product_id
    join public.product_variants v on v.product_id = cl.product_id
    join public.variant_countries vc on vc.variant_id = v.id and vc.country_code = p_country and vc.is_active
    left join public.media m on m.id = v.image_id
   where cl.country_code = p_country and cl.is_visible;
$$;

comment on function public.catalog_feed(text) is 'Feed de productos para Meta (D-077): una fila por variante activa y visible en el país. Solo service_role.';
revoke execute on function public.catalog_feed(text) from public, anon, authenticated;
grant execute on function public.catalog_feed(text) to service_role;
