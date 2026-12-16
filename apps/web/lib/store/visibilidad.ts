import 'server-only';
/**
 * D-074: países cuya tienda ve el cliente (`country_settings.storefront_visible`, interruptor en Pagos y países).
 * Colombia siempre está (país por defecto; la base no deja ocultarla). Si la lectura falla, se muestran todos: un
 * error de red no debe tumbar la tienda de un país que está a la venta.
 */
import { unstable_cache } from 'next/cache';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { usarSupabase } from './checkout-datos';
import { PAISES, PAIS_POR_DEFECTO } from './pais';
import type { CodigoPais } from './types';

export function filtrarVisibles(filas: readonly { country_code: string; storefront_visible: boolean | null }[]): CodigoPais[] {
  const ocultos = new Set(filas.filter((f) => f.storefront_visible === false).map((f) => f.country_code.toLowerCase()));
  return PAISES.filter((p) => p === PAIS_POR_DEFECTO || !ocultos.has(p));
}

const leer = unstable_cache(
  async (): Promise<CodigoPais[]> => {
    const { data, error } = await crearClienteServicio().from('country_settings').select('country_code, storefront_visible');
    if (error) {
      console.error('[tienda] visibilidad de países no leída:', error.code ?? 'error');
      return [...PAISES];
    }
    return filtrarVisibles((data ?? []) as { country_code: string; storefront_visible: boolean | null }[]);
  },
  ['paises-visibles'],
  { revalidate: 60, tags: ['checkout-config'] },
);

export async function paisesVisibles(): Promise<CodigoPais[]> {
  if (!usarSupabase()) return [...PAISES];
  try {
    return await leer();
  } catch {
    return [...PAISES];
  }
}

export async function paisVisible(pais: string): Promise<boolean> {
  return (await paisesVisibles()).includes(pais.toLowerCase() as CodigoPais);
}
