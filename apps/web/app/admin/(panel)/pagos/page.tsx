import type { Metadata } from 'next';
import { FormularioAjustesPais } from '@/components/admin/FormularioAjustesPais';
import { FormularioDespachoInterno } from '@/components/admin/FormularioDespachoInterno';
import { FormularioMetodoPago } from '@/components/admin/FormularioMetodoPago';
import { FormularioWhatsappAsesor } from '@/components/admin/FormularioWhatsappAsesor';
import { PestanasPais, leerPais } from '@/components/admin/PestanasPais';
import { ETIQUETA_METODO, MONEDA_PAIS } from '@/lib/admin/pagos/ajustes';
import { leerAjustes } from '@/lib/admin/pagos/ajustes-servidor';
import { leerDespachoInterno } from '@/lib/admin/pagos/despacho-interno-servidor';
import { configCheckout } from '@/lib/store/checkout-datos';
import { leerWhatsappAsesor } from '@/lib/admin/pagos/whatsapp-asesor-servidor';
import { requerirAdmin } from '@/lib/auth/guard';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { ciudadesDespacho, guardarAjustesPais, guardarDespachoInterno, guardarMetodo, guardarWhatsappAsesor } from './acciones';

export const metadata: Metadata = { title: 'Pagos y países' };

export default async function PaginaPagos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requerirAdmin({ modulo: 'pagos' });
  const pais = leerPais((await searchParams).pais);
  const moneda = MONEDA_PAIS[pais];
  const cliente = crearClienteServicio();
  const [{ pais: ajustes, metodos }, whatsapp, internas, config] = await Promise.all([
    leerAjustes(cliente, pais),
    leerWhatsappAsesor(cliente, pais),
    leerDespachoInterno(cliente, pais),
    configCheckout(pais === 'CO' ? 'co' : 'ec'),
  ]);

  return (
    <>
      <div className="adm-cabecera">
        <h1>Pagos y países</h1>
      </div>
      <p className="adm-suave">
        Todo lo comercial es por país. Los montos se escriben en {moneda === 'COP' ? 'pesos colombianos' : 'dólares'}; el
        servidor recalcula precios, recargos y abonos al crear cada pedido.
      </p>
      <PestanasPais base="/admin/pagos" actual={pais} />

      <section aria-labelledby="h-ajustes">
        <h2 id="h-ajustes">Ajustes del país</h2>
        {ajustes ? (
          // `key` por país: al cambiar de pestaña el formulario se reinicia con sus valores.
          <FormularioAjustesPais key={pais} pais={pais} moneda={moneda} inicial={ajustes} accion={guardarAjustesPais} />
        ) : (
          <p className="adm-vacio">Este país aún no tiene ajustes cargados. Pide al equipo técnico que corra el seed.</p>
        )}
      </section>

      <section aria-labelledby="h-despacho">
        <h2 id="h-despacho">Despacho interno</h2>
        <p className="adm-suave">
          Los pedidos a estas ciudades los entrega el equipo propio: no se envían a MasterShop ni imprimen guía. Quedan en
          «Despacho interno» y se marcan entregados desde el pedido.
        </p>
        <FormularioDespachoInterno
          key={pais}
          pais={pais}
          inicial={internas}
          regiones={config.regiones}
          etiquetaRegion={pais === 'CO' ? 'Departamento' : 'Provincia'}
          ciudadesDe={ciudadesDespacho}
          guardar={guardarDespachoInterno}
        />
      </section>

      <section aria-labelledby="h-whatsapp">
        <h2 id="h-whatsapp">WhatsApp del asesor</h2>
        <p className="adm-suave">
          Número y mensaje del botón flotante «Hablar con un asesor» de la tienda de este país. Cada país tiene el suyo y el
          cambio se ve en la tienda sin desplegar.
        </p>
        {whatsapp ? (
          <FormularioWhatsappAsesor key={pais} pais={pais} inicial={whatsapp} accion={guardarWhatsappAsesor} />
        ) : (
          <p className="adm-vacio">Este país aún no tiene ajustes cargados. Pide al equipo técnico que corra el seed.</p>
        )}
      </section>

      <section aria-labelledby="h-metodos">
        <h2 id="h-metodos">Métodos de pago</h2>
        <p className="adm-suave">
          La contra entrega solo se puede activar si está habilitada en los ajustes del país. Cada método necesita además
          sus credenciales activas en Integraciones.
        </p>
        {metodos.length === 0 ? (
          <p className="adm-vacio">Este país aún no tiene métodos de pago cargados.</p>
        ) : (
          metodos.map((m) => (
            <FormularioMetodoPago
              key={`${pais}-${m.method}`}
              pais={pais}
              moneda={moneda}
              etiqueta={ETIQUETA_METODO[m.method]}
              inicial={m}
              accion={guardarMetodo}
            />
          ))
        )}
      </section>
    </>
  );
}
