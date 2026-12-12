import type { Metadata } from 'next';
import Link from 'next/link';
import { AtajosPedidos } from '@/components/admin/AtajosPedidos';
import { FiltrosPedidos, ID_BUSQUEDA_PEDIDOS } from '@/components/admin/FiltrosPedidos';
import { EstadoEnLista } from '@/components/admin/EstadoEnLista';
import { Paginacion } from '@/components/admin/Paginacion';
import { RefrescoPanel } from '@/components/admin/RefrescoPanel';
import { etiquetaCanal } from '@/lib/admin/pedidos/canales';
import { ETIQUETA_GESTION } from '@/lib/admin/pedidos/cobro';
import { enlacesContacto } from '@/lib/admin/pedidos/contacto';
import { ETIQUETA_ESTADO_PEDIDO, ETIQUETA_METODO_PAGO } from '@/lib/admin/pedidos/etiquetas';
import { opcionesEstado } from '@/lib/admin/pedidos/opciones-estado';
import { dinero, listarPedidos, pedidosConGuia } from '@/lib/admin/pedidos/detalle-servidor';
import { leerFiltrosPedido, parametrosDeFiltros } from '@/lib/admin/pedidos/filtros';
import { requerirAdmin } from '@/lib/auth/guard';
import { puede } from '@/lib/auth/permissions';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';

export const metadata: Metadata = { title: 'Pedidos' };

const fecha = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });

export default async function PaginaPedidos({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requerirAdmin({ modulo: 'pedidos', accion: 'pedidos.ver' });
  const filtros = leerFiltrosPedido(await searchParams);
  const parametros = parametrosDeFiltros(filtros);
  const hayFiltros = Object.keys(parametros).length > 0;
  const cliente = crearClienteServicio();
  const { filas, total } = await listarPedidos(cliente, filtros);
  const conGuia = await pedidosConGuia(cliente, filas.map((f) => f.id));
  const permisos = {
    corregir: puede(admin.rol, 'pedidos.cambiar_estado'),
    confirmar: puede(admin.rol, 'pedidos.confirmar_abono'),
    marcarPagado: puede(admin.rol, 'pedidos.marcar_pagado'),
    cancelar: puede(admin.rol, 'pedidos.cancelar'),
  };

  return (
    <>
      <h1>Pedidos</h1>
      <RefrescoPanel />
      <p>
        <Link href="/admin/pedidos/nuevo" className="adm-enlace-boton">
          Crear pedido
        </Link>
      </p>
      <AtajosPedidos idBusqueda={ID_BUSQUEDA_PEDIDOS} />
      <FiltrosPedidos filtros={filtros} />
      <p className="adm-suave adm-chico adm-atajos-teclado">
        Atajos: <kbd>/</kbd> buscar · <kbd>j</kbd> / <kbd>k</kbd> bajar y subir por la lista · <kbd>Enter</kbd> abrir el pedido
      </p>
      {filas.length === 0 ? (
        <p className="adm-vacio">{hayFiltros ? 'Ningún pedido coincide con esos filtros.' : 'Aún no hay pedidos.'}</p>
      ) : (
        <div className="adm-tabla-caja">
          <table className="adm-tabla adm-tabla-apilada">
            <caption className="adm-suave">Pedidos más recientes primero</caption>
            <thead>
              <tr>
                <th scope="col">Pedido</th>
                <th scope="col">Cliente</th>
                <th scope="col">WhatsApp</th>
                <th scope="col">País</th>
                <th scope="col">Estado</th>
                <th scope="col">Pago</th>
                <th scope="col">Canal</th>
                <th scope="col">Total</th>
                <th scope="col">Ciudad</th>
                <th scope="col">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id}>
                  <td>
                    <Link href={`/admin/pedidos/${f.id}`} data-fila-pedido>
                      {f.number}
                    </Link>
                  </td>
                  <td data-etiqueta="Cliente">{[f.contact_first_name, f.contact_last_name].filter(Boolean).join(' ') || '—'}</td>
                  <td data-etiqueta="WhatsApp">
                    {(() => {
                      const contacto = enlacesContacto(f.contact_phone_e164);
                      return contacto ? (
                        <a href={contacto.whatsapp} target="_blank" rel="noopener noreferrer">
                          {f.contact_phone_e164}
                        </a>
                      ) : (
                        f.contact_phone_e164 || '—'
                      );
                    })()}
                  </td>
                  <td data-etiqueta="País">{f.country_code}</td>
                  <td data-etiqueta="Estado">
                    <span className="adm-insignia">{ETIQUETA_ESTADO_PEDIDO[f.status] ?? f.status}</span>
                    {f.status === 'esperando_abono' ? (
                      <span className={f.wa_follow_up === 'sin_atender' ? 'adm-insignia adm-insignia-aviso' : 'adm-insignia'}>
                        {ETIQUETA_GESTION[f.wa_follow_up]}
                      </span>
                    ) : null}
                    <EstadoEnLista
                      id={f.id}
                      numero={f.number}
                      opciones={opcionesEstado({ status: f.status, payment_method: f.payment_method, confirmado: f.paid_at !== null || conGuia.has(f.id) }, permisos)}
                    />
                  </td>
                  <td data-etiqueta="Pago">{ETIQUETA_METODO_PAGO[f.payment_method] ?? f.payment_method}</td>
                  <td data-etiqueta="Canal">{etiquetaCanal(f.sale_source)}</td>
                  <td data-etiqueta="Total">{dinero(f.total_customer, f.currency_code)}</td>
                  <td data-etiqueta="Ciudad" className="adm-suave">{f.shipping_city_name ?? '—'}</td>
                  <td data-etiqueta="Fecha" className="adm-suave">{fecha.format(new Date(f.created_at))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Paginacion base="/admin/pedidos" total={total} pagina={filtros.pagina} parametros={parametros} />
    </>
  );
}
