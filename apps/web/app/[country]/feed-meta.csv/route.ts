import { z } from 'zod';
import { llamarRpc } from '@/lib/db/cliente';
import { tienda } from '@/lib/store/datos';
import { articuloFeed, csvFeed, filaFeedSchema } from '@/lib/store/feed-meta';
import { esPais } from '@/lib/store/pais';
import { SITIO } from '@/lib/store/seo';
import { paisVisible } from '@/lib/store/visibilidad';

/**
 * `GET /{pais}/feed-meta.csv` (D-077): feed de productos para el catálogo de Meta («Fuente de datos» programada). Solo
 * productos y variantes visibles en ese país. Meta lo descarga como mucho cada hora: caché de 1 h.
 */
export const revalidate = 3600;

export async function GET(_req: Request, { params }: { params: Promise<{ country: string }> }) {
  const { country: pais } = await params;
  if (!esPais(pais) || !(await paisVisible(pais))) return new Response('No encontrado', { status: 404 });
  const [filas, ajustes] = await Promise.all([
    llamarRpc('catalog_feed', { p_country: pais.toUpperCase() }, z.array(filaFeedSchema)),
    tienda().ajustes(pais),
  ]);
  const articulos = filas
    .map((f) => articuloFeed(f, pais, { sitio: SITIO, nombreTienda: ajustes.nombreTienda }))
    .filter((a): a is NonNullable<typeof a> => a !== null);
  return new Response(csvFeed(articulos), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
