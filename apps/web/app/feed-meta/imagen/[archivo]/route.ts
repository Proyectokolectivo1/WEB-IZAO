import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { raizMedia } from '@/lib/admin/media/guardar';
import { clienteDb } from '@/lib/db/cliente';
import { varianteParaFeed } from '@/lib/store/feed-meta';

/**
 * `GET /feed-meta/imagen/{media}.jpg` (D-077): la imagen de un producto en JPEG para el feed del catálogo de Meta, que
 * solo acepta JPEG o PNG (la tienda guarda WebP). Solo medios de productos (`product/…`): garantías, reseñas y capturas
 * nunca salen por aquí. Variante de ~1200 px (Meta pide al menos 500 × 500). Caché pública de un día.
 */
sharp.cache(false);

const ARCHIVO = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/i;

const noEncontrado = () => new Response('No encontrado', { status: 404 });

export async function GET(_req: Request, { params }: { params: Promise<{ archivo: string }> }) {
  const { archivo } = await params;
  const id = ARCHIVO.exec(archivo)?.[1];
  if (!id) return noEncontrado();
  const { data, error } = await clienteDb().from('media').select('base_path, variants').eq('id', id).maybeSingle();
  if (error || !data || typeof data.base_path !== 'string' || !data.base_path.startsWith('product/')) return noEncontrado();
  const relativa = varianteParaFeed(data.variants);
  if (!relativa || !relativa.startsWith('product/')) return noEncontrado();
  const raiz = path.resolve(raizMedia());
  const ruta = path.resolve(raiz, relativa);
  if (!ruta.startsWith(raiz + path.sep)) return noEncontrado();
  try {
    const jpg = await sharp(await readFile(ruta), { limitInputPixels: 25_000_000 })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    return new Response(new Uint8Array(jpg), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return noEncontrado();
  }
}
