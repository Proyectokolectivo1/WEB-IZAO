import '../../pedidos.css';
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
import { tonoEstado } from '@/lib/admin/pedidos/tono-estado';
import { dinero, listarPedidos, pedidosConGuia } from '@/lib/admin/pedidos/detalle-servidor';
import { leerFiltrosPedido, parametrosDeFiltros } from '@/lib/admin/pedidos/filtros';
import { requerirAdmin } from '@/lib/auth/guard';
import { puede } from '@/lib/auth/permissions';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';

export const metadata: Metadata = { title: 'Pedidos' };

const fecha = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });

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
      <div className="ped-cabecera">
        <div>
          <h1>Pedidos</h1>
          <p className="adm-suave adm-chico">{total === 1 ? '1 pedido' : `${total} pedidos`}{hayFiltros ? ' con estos filtros' : ''}</p>
        </div>
        <Link href="/admin/pedidos/nuevo" className="adm-enlace-boton">
          <span aria-hidden="true">+</span> Crear pedido
        </Link>
      </div>
      <RefrescoPanel />
      <AtajosPedidos idBusqueda={ID_BUSQUEDA_PEDIDOS} />
      <div className="ped-filtros">
        <FiltrosPedidos filtros={filtros} />
      </div>
      <p className="adm-suave adm-chico adm-atajos-teclado">
        Atajos: <kbd>/</kbd> buscar · <kbd>j</kbd> / <kbd>k</kbd> bajar y subir por la lista · <kbd>Enter</kbd> abrir el pedido
      </p>
      {filas.length === 0 ? (
        <p className="adm-vacio">{hayFiltros ? 'Ningún pedido coincide con esos filtros.' : 'Aún no hay pedidos.'}</p>
      ) : (
        <div className="adm-tabla-caja ped-lista">
          <table className="adm-tabla adm-tabla-apilada">
            <caption className="adm-suave">Pedidos más recientes primero</caption>
            <thead>
              <tr>
                <th scope="col">Pedido</th>
                <th scope="col">Cliente</th>
                <th scope="col">Estado</th>
                <th scope="col">Pago y canal</th>
                <th scope="col">Total</th>
                <th scope="col">Destino</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const contacto = enlacesContacto(f.contact_phone_e164);
                return (
                  <tr key={f.id}>
                    <td>
                      <Link href={`/admin/pedidos/${f.id}`} data-fila-pedido className="ped-principal">
                        {f.number}
                      </Link>
                      <span className="ped-secundario">{fecha.format(new Date(f.created_at))}</span>
                    </td>
                    <td data-etiqueta="Cliente">
                      <div className="ped-celda">
                        <span className="ped-principal">{[f.contact_first_name, f.contact_last_name].filter(Boolean).join(' ') || '—'}</span>
                        {contacto ? (
                          <a href={contacto.whatsapp} target="_blank" rel="noopener noreferrer" className="ped-secundario">
                            {f.contact_phone_e164}
                          </a>
                        ) : (
                          <span className="ped-secundario">{f.contact_phone_e164 || '—'}</span>
                        )}
                      </div>
                    </td>
                    <td data-etiqueta="Estado">
                      <div className="ped-celda">
                        <EstadoEnLista
                          id={f.id}
                          numero={f.number}
                          etiqueta={ETIQUETA_ESTADO_PEDIDO[f.status] ?? f.status}
                          tono={tonoEstado(f.status)}
                          opciones={opcionesEstado({ status: f.status, payment_method: f.payment_method, confirmado: f.paid_at !== null || conGuia.has(f.id) }, permisos)}
                        />
                        {f.status === 'esperando_abono' ? <span className="ped-nota">{ETIQUETA_GESTION[f.wa_follow_up]}</span> : null}
                      </div>
                    </td>
                    <td data-etiqueta="Pago">
                      <div className="ped-celda">
                        <span className="ped-principal">{ETIQUETA_METODO_PAGO[f.payment_method] ?? f.payment_method}</span>
                        <span className="ped-canal">{etiquetaCanal(f.sale_source)}</span>
                      </div>
                    </td>
                    <td data-etiqueta="Total" className="ped-total">{dinero(f.total_customer, f.currency_code)}</td>
                    <td data-etiqueta="Destino">
                      <div className="ped-celda">
                        <span className="ped-principal">{f.shipping_city_name ?? '—'}</span>
                        <span className="ped-secundario">{f.country_code === 'CO' ? 'Colombia' : 'Ecuador'}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Paginacion base="/admin/pedidos" total={total} pagina={filtros.pagina} parametros={parametros} />
    </>
  );
}
