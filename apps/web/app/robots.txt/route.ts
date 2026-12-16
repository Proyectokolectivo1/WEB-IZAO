import { SITIO } from '@/lib/store/seo';
import { paisesVisibles } from '@/lib/store/visibilidad';
import { textoRobots } from '@/lib/store/sitemap';

/** `GET /robots.txt`: permite el sitio público, cierra panel, API y pantallas privadas, y apunta a los sitemaps. */
export const revalidate = 300;

export async function GET() {
  // D-074: solo los países visibles en la tienda.
  const paises = await paisesVisibles();
  return new Response(textoRobots(SITIO, paises), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
