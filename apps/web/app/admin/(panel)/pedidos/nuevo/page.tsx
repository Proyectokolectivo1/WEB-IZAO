import type { Metadata } from 'next';
import Link from 'next/link';
import { formatMoney, money } from '@izao/core/money';
import { FormularioVenta, type ProductoVenta } from '@/components/admin/FormularioVenta';
import { requerirAdmin } from '@/lib/auth/guard';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { fuenteSupabase } from '@/lib/checkout/fuente-supabase';
import { configCheckout } from '@/lib/store/checkout-datos';
import { ciudadesVenta, crearVenta } from './acciones';

export const metadata: Metadata = { title: 'Crear pedido' };

async function productosDe(pais: 'CO' | 'EC'): Promise<ProductoVenta[]> {
  const { data, error } = await crearClienteServicio().from('variant_countries').select('variant_id').eq('country_code', pais).eq('is_active', true).limit(2000);
  if (error) throw new Error('No se pudieron leer los productos.');
  const ids = (data ?? []).map((f) => f.variant_id);
  const salida: ProductoVenta[] = [];
  const moneda = pais === 'CO' ? 'COP' : 'USD';
  for (let i = 0; i < ids.length; i += 100) {
    for (const v of (await fuenteSupabase.variantes(pais, ids.slice(i, i + 100))).values()) {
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

export default async function PaginaNuevoPedido({ searchParams }: { searchParams: Promise<{ pais?: string }> }) {
  await requerirAdmin({ modulo: 'pedidos', accion: 'pedidos.confirmar_abono' });
  const pais = (await searchParams).pais === 'EC' ? 'EC' : 'CO';
  const pagina = pais === 'CO' ? 'co' : 'ec';
  const [config, productos] = await Promise.all([configCheckout(pagina), productosDe(pais)]);

  return (
    <>
      <p>
        <Link href="/admin/pedidos">← Volver a pedidos</Link>
      </p>
      <h1>Crear pedido</h1>
      <p className="adm-suave">
        País:{' '}
        {pais === 'CO' ? <strong>Colombia</strong> : <Link href="/admin/pedidos/nuevo?pais=CO">Colombia</Link>} ·{' '}
        {pais === 'EC' ? <strong>Ecuador</strong> : <Link href="/admin/pedidos/nuevo?pais=EC">Ecuador</Link>}
      </p>
      <FormularioVenta
        key={pais}
        pais={pais}
        productos={productos}
        regiones={config.regiones}
        tiposDocumento={config.tiposDocumento}
        conContraEntrega={config.codHabilitado}
        crear={crearVenta}
        ciudades={ciudadesVenta}
      />
    </>
  );
}
