import { SITIO } from '@/lib/store/seo';
import { paisesVisibles } from '@/lib/store/visibilidad';
import { xmlIndice } from '@/lib/store/sitemap';

/** `GET /sitemap.xml`: índice con el sitemap de cada país (§5.2). */
export const revalidate = 300;

export async function GET() {
  // D-074: solo los países visibles en la tienda.
  const paises = await paisesVisibles();
  return new Response(xmlIndice(SITIO, paises.map((p) => `/${p}/sitemap.xml`)), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
