import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { PARAMETROS_ATRIBUCION } from '@/lib/store/atribucion/captura';
import { PAIS_POR_DEFECTO, esPais, paisPorCabeceras } from '@/lib/store/pais';
import { paisesVisibles } from '@/lib/store/visibilidad';

/**
 * `/` lleva al país de la cookie `country`; sin cookie, al país que indica la cabecera de geolocalización por IP
 * (`paisPorCabeceras`, D-063) y, si no hay, a Colombia. Cualquier otro valor cae en `/co` (§5.1). Conserva `ref`, UTM y click IDs para que el enlace
 * de un influencer o de un anuncio sin país no pierda su atribución.
 */
export default async function Inicio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const pais = (await cookies()).get('country')?.value?.toLowerCase();
  const sp = await searchParams;
  const reenviar = new URLSearchParams();
  for (const k of PARAMETROS_ATRIBUCION) {
    const v = sp[k];
    const valor = Array.isArray(v) ? v[0] : v;
    if (valor) reenviar.set(k, valor);
  }
  const consulta = reenviar.toString();
  const elegido = esPais(pais) ? pais : paisPorCabeceras(await headers()) ?? PAIS_POR_DEFECTO;
  // D-074: un país oculto en el panel nunca recibe visitas; va al país por defecto.
  const destino = (await paisesVisibles()).includes(elegido) ? elegido : PAIS_POR_DEFECTO;
  redirect(`/${destino}${consulta ? `?${consulta}` : ''}`);
}
