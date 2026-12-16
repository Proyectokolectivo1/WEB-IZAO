import 'server-only';
import { formatMoney, money } from '@izao/core/money';
import type { ProductoVenta } from '@/components/admin/FormularioVenta';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { fuenteSupabase } from '@/lib/checkout/fuente-supabase';

/** Variantes vendibles del país con existencias, para buscar y agregar en la venta manual y en la edición (D-070). */
export async function productosDe(pais: 'CO' | 'EC'): Promise<ProductoVenta[]> {
  const { data, error } = await crearClienteServicio().from('variant_countries').select('variant_id').eq('country_code', pais).eq('is_active', true).limit(2000);
  if (error) throw new Error('No se pudieron leer los productos.');
  const ids = (data ?? []).map((f) => f.variant_id);
  const salida: ProductoVenta[] = [];
  const moneda = pais === 'CO' ? 'COP' : 'USD';
  // Las tandas se piden a la vez: en serie, abrir la pantalla tardaba varios segundos.
  const tandas = [];
  for (let i = 0; i < ids.length; i += 100) tandas.push(fuenteSupabase.variantes(pais, ids.slice(i, i + 100)));
  for (const tanda of await Promise.all(tandas)) {
    for (const v of tanda.values()) {
      if (!v.vendible || v.precio === null || v.disponible < 1) continue;
      salida.push({
        id: v.variant_id,
        texto: `${v.nombre}${v.etiqueta ? ` · ${v.etiqueta}` : ''} (${v.sku})`,
        precio: formatMoney(money(v.precio, moneda)),
        disponible: v.disponible,
      });
    }
  }
  return salida.sort((a, b) => a.texto.localeCompare(b.texto, 'es'));
}
