/**
 * Feed de productos para el catálogo de Meta (D-077). Una fila por variante visible en el país, con el mismo `id` que
 * envían ViewContent, AddToCart y Purchase (`idContenido`: SKU o id de la variante), así el catálogo coincide con los
 * eventos del píxel y de la API de Conversiones. Formato CSV según la referencia de campos del catálogo de Meta
 * (https://developers.facebook.com/docs/marketing-api/catalog/reference).
 *
 * Regla 7: `brand` es el nombre de la tienda, nunca el de una marca de terceros; nada afirma originalidad ni afiliación.
 * Las imágenes van en JPG por la ruta `/feed-meta/imagen/{media}.jpg` (Meta solo acepta JPEG o PNG; la tienda guarda WebP).
 */
import { z } from 'zod';
import { idContenido } from '@izao/meta-pixel';
import { textoPlano } from './ficha-seo';
import { aTextoEditable, monedaDe } from './pais';
import type { CodigoPais } from './types';

const media = z.object({ media_id: z.string() }).passthrough().nullable();

export const filaFeedSchema = z.object({
  variant_id: z.string(),
  product_id: z.string(),
  sku: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  variant_count: z.number().nullable(),
  size: z.string().nullable(),
  description: z.string().nullable(),
  price: z.number(),
  compare_at_price: z.number().nullable(),
  in_stock: z.boolean(),
  image: media,
  img_primary: media,
});
export type FilaFeedDb = z.infer<typeof filaFeedSchema>;

export const COLUMNAS_FEED = [
  'id',
  'item_group_id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'sale_price',
  'link',
  'image_link',
  'brand',
  'size',
] as const;

type ArticuloFeed = Record<(typeof COLUMNAS_FEED)[number], string>;

const MAX_TITULO = 200;
const MAX_DESCRIPCION = 5000;

/** Precio en el formato de Meta: número con punto decimal, un espacio y el código ISO 4217 («179900 COP», «12.50 USD»). */
export function precioMeta(menor: number, pais: CodigoPais): string {
  return `${aTextoEditable(menor, pais)} ${monedaDe(pais)}`;
}

export function articuloFeed(f: FilaFeedDb, pais: CodigoPais, o: { sitio: string; nombreTienda: string }): ArticuloFeed | null {
  const imagen = f.image ?? f.img_primary;
  // Sin imagen Meta rechaza el artículo: mejor no enviarlo.
  if (!imagen) return null;
  const variosTamanos = (f.variant_count ?? 1) > 1 && f.size;
  const titulo = (variosTamanos ? `${f.name} ${f.size}` : f.name).slice(0, MAX_TITULO);
  let descripcion = textoPlano(f.description, MAX_DESCRIPCION);
  // Meta pide una descripción distinta del título.
  if (!descripcion || descripcion === titulo) descripcion = `${titulo} · ${o.nombreTienda}`;
  const enOferta = f.compare_at_price !== null && f.compare_at_price > f.price;
  return {
    id: idContenido(f.sku, f.variant_id),
    item_group_id: f.product_id,
    title: titulo,
    description: descripcion,
    availability: f.in_stock ? 'in stock' : 'out of stock',
    condition: 'new',
    price: precioMeta(enOferta ? f.compare_at_price! : f.price, pais),
    sale_price: enOferta ? precioMeta(f.price, pais) : '',
    link: `${o.sitio}/${pais}/perfume/${f.slug}`,
    image_link: `${o.sitio}/feed-meta/imagen/${imagen.media_id}.jpg`,
    brand: o.nombreTienda,
    size: f.size ?? '',
  };
}

/** Campo CSV: siempre entre comillas dobles, comillas internas duplicadas y sin saltos de línea. */
function campo(v: string): string {
  return `"${v.replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
}

export function csvFeed(articulos: readonly ArticuloFeed[]): string {
  const filas = [COLUMNAS_FEED.join(',')];
  for (const a of articulos) filas.push(COLUMNAS_FEED.map((c) => campo(a[c])).join(','));
  return `${filas.join('\n')}\n`;
}

const ANCHO_PREFERIDO = 1200;

/** Ruta relativa de la variante más cercana a 1200 px (la más grande si ninguna llega). */
export function varianteParaFeed(variantes: unknown): string | null {
  if (typeof variantes !== 'object' || variantes === null) return null;
  const lista = Object.entries(variantes as Record<string, unknown>)
    .map(([w, r]) => [Number(w), r] as const)
    .filter((e): e is readonly [number, string] => Number.isFinite(e[0]) && e[0] > 0 && typeof e[1] === 'string' && e[1].length > 0)
    .sort((a, b) => a[0] - b[0]);
  if (lista.length === 0) return null;
  return (lista.find(([w]) => w >= ANCHO_PREFERIDO) ?? lista[lista.length - 1]!)[1];
}
