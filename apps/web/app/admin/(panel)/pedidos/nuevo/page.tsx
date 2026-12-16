import '../../../pedidos.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FormularioVenta } from '@/components/admin/FormularioVenta';
import { productosDe } from '@/lib/admin/pedidos/productos-venta';
import { requerirAdmin } from '@/lib/auth/guard';
import { configCheckout } from '@/lib/store/checkout-datos';
import { ciudadesVenta, crearVenta } from './acciones';

export const metadata: Metadata = { title: 'Crear pedido' };

export default async function PaginaNuevoPedido({ searchParams }: { searchParams: Promise<{ pais?: string }> }) {
  await requerirAdmin({ modulo: 'pedidos', accion: 'pedidos.confirmar_abono' });
  const pais = (await searchParams).pais === 'EC' ? 'EC' : 'CO';
  const pagina = pais === 'CO' ? 'co' : 'ec';
  const [config, productos] = await Promise.all([configCheckout(pagina), productosDe(pais)]);

  return (
    <>
      <Link href="/admin/pedidos" className="nvo-volver">
        ← Volver a pedidos
      </Link>
      <div className="ped-cabecera">
        <div>
          <h1>Crear pedido</h1>
          <p className="adm-suave adm-chico">Venta por WhatsApp, redes u otro canal.</p>
        </div>
        <nav className="nvo-pais" aria-label="País">
          {(['CO', 'EC'] as const).map((p) => (
            <Link key={p} href={`/admin/pedidos/nuevo?pais=${p}`} aria-current={pais === p ? 'page' : undefined}>
              {p === 'CO' ? 'Colombia' : 'Ecuador'}
            </Link>
          ))}
        </nav>
      </div>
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
