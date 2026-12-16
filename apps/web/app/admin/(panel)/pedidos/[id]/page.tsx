import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ESTADOS_REINTENTO_ENVIO } from '@izao/mastershop';
import { money, toDecimalString, type CurrencyCode } from '@izao/core/money';
import { destinosCorreccion, isOrderStatus, puedeTransicionar } from '@izao/core/order-state';
import { RefrescoPanel } from '@/components/admin/RefrescoPanel';
import { CambiarEstadoPedido } from '@/components/admin/CambiarEstadoPedido';
import { AccionConTexto, AccionSimple, FormularioNota } from '@/components/admin/AccionesPedido';
import { ConfirmacionContraEntrega } from '@/components/admin/ConfirmacionContraEntrega';
import { EditarDireccionPedido, EditarProductosPedido } from '@/components/admin/EdicionPedido';
import { puedeEditarDireccion, puedeEditarProductos } from '@/lib/admin/pedidos/edicion';
import { productosDe } from '@/lib/admin/pedidos/productos-venta';
import { configCheckout } from '@/lib/store/checkout-datos';
import { ciudadesVenta } from '../nuevo/acciones';
import { FotoProductoPedido } from '@/components/admin/FotoProductoPedido';
import { ETIQUETA_GESTION, evaluarCobro } from '@/lib/admin/pedidos/cobro';
import { enlacesContacto, textoDocumento } from '@/lib/admin/pedidos/contacto';
import { dinero, obtenerDetallePedido } from '@/lib/admin/pedidos/detalle-servidor';
import { impresionManualAtendida, textoImpresionManual } from '@/lib/admin/pedidos/impresion-manual';
import { advertenciaCancelar, haySolicitudReembolso, pagosPorReembolsar, textoReembolso } from '@/lib/admin/pedidos/reembolso';
import {
  ETIQUETA_ALERTA,
  ETIQUETA_ESTADO_PEDIDO,
  ETIQUETA_EVENTO,
  ETIQUETA_IMPRESION,
  ETIQUETA_MENSAJE,
  ETIQUETA_METODO_PAGO,
  ETIQUETA_TIPO_IMPRESION,
} from '@/lib/admin/pedidos/etiquetas';
import { ETIQUETA_CLAVE, type ClavePlantilla } from '@/lib/admin/whatsapp/etiquetas';
import { requerirAdmin } from '@/lib/auth/guard';
import { puede } from '@/lib/auth/permissions';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { agregarNota, cambiarEstado, cambiarGestion, cancelarPedido, confirmarAbono, guardarDireccion, guardarProductos, marcarEntregadoInterno, marcarPagado, previsualizarProductos, reenviarCobro, reimprimirEtiqueta, reintentarEnvio } from '../acciones';

export const metadata: Metadata = { title: 'Detalle del pedido' };

const PAIS: Record<string, string> = { CO: 'Colombia', EC: 'Ecuador' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatoFecha(zona: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: zona });
}

export default async function DetallePedido({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requerirAdmin({ modulo: 'pedidos', accion: 'pedidos.ver' });
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const d = await obtenerDetallePedido(crearClienteServicio(), id);
  if (!d) notFound();

  const { pedido: p } = d;
  const contacto = enlacesContacto(p.contact_phone_e164);
  const documento = textoDocumento(p.document_type, p.document_number);
  // Las fechas se muestran en la zona del país del pedido (Bogotá para CO; Guayaquil para EC).
  const fecha = formatoFecha(p.country_code === 'EC' ? 'America/Guayaquil' : 'America/Bogota');
  const porConfirmar = evaluarCobro(p).aplica;
  const mensajeAsesor = `Hola ${p.contact_first_name}, te escribimos de Izao Perfumería para confirmar el envío de tu pedido ${p.number} por ${dinero(p.total_customer, p.currency_code)}.`;
  // Qué acciones aplican según el estado (la regla real la vuelve a comprobar el servidor) y el permiso del rol.
  const puedeCancelar = puede(admin.rol, 'pedidos.cancelar') && isOrderStatus(p.status) && puedeTransicionar(p.status, 'cancelado');
  const puedeMarcarPagado = puede(admin.rol, 'pedidos.marcar_pagado') && (p.status === 'pendiente_manual' || p.status === 'expirado');
  const puedeReintentar = puede(admin.rol, 'pedidos.reintentar_envio');
  const reintentoValido = ESTADOS_REINTENTO_ENVIO.has(p.status);
  const puedeReimprimir = puede(admin.rol, 'pedidos.reimprimir');
  const urlEtiqueta = d.envio?.etiqueta_url ?? null;
  const hayEtiqueta = d.envio?.etiqueta_lista === true || urlEtiqueta !== null;
  const whatsappFallo = d.mensajes.some((m) => m.status === 'failed');
  const notas = d.eventos.filter((e) => e.type === 'nota_interna' && e.nota);
  // D-061: cancelado desde error_transportadora con dinero cobrado → reembolso manual en el proveedor.
  const reembolsoPendiente =
    p.status === 'cancelado' && haySolicitudReembolso(d.eventos)
      ? (textoReembolso(pagosPorReembolsar(d.pagos), p.currency_code, p.paid_at !== null) ?? 'Requiere reembolso manual.')
      : null;
  // D-062: el flete superó el umbral del país y la guía no se imprimió sola; se avisa hasta imprimirla desde el panel.
  const impresionManual = d.impresion_manual && !impresionManualAtendida(d.impresiones) ? textoImpresionManual(d.impresion_manual, p.currency_code) : null;
  const hayImpresionEtiqueta = d.impresiones.some((i) => i.type === 'label');
  // D-070: corregir antes de MasterShop. Sin envío creado allá; los productos, solo en contra entrega.
  const sinEnvioRemoto = !d.envio?.en_mastershop;
  const editaDireccion = sinEnvioRemoto && puede(admin.rol, 'pedidos.editar_direccion') && puedeEditarDireccion(p);
  const editaProductos =
    sinEnvioRemoto && puede(admin.rol, 'pedidos.editar_productos') && puedeEditarProductos(p) && d.items.every((i) => i.variant_id !== null);
  const paginaPais = p.country_code === 'EC' ? 'ec' : 'co';
  const [productosEdicion, regionesEdicion] = await Promise.all([
    editaProductos ? productosDe(p.country_code === 'EC' ? 'EC' : 'CO') : Promise.resolve([]),
    editaDireccion ? configCheckout(paginaPais).then((c) => c.regiones) : Promise.resolve([]),
  ]);

  return (
    <>
      <p className="adm-migas">
        <Link href="/admin/pedidos">Pedidos</Link> / {p.number}
      </p>
      <div className="adm-cabecera">
        <RefrescoPanel />
        <h1>Pedido {p.number}</h1>
        <span className="adm-insignia">{ETIQUETA_ESTADO_PEDIDO[p.status] ?? p.status}</span>
        {d.envio?.has_novelty ? <span className="adm-insignia adm-insignia-aviso">Novedad</span> : null}
        {p.status === 'error_transportadora' ? <span className="adm-insignia adm-insignia-aviso">Error transportadora</span> : null}
        {p.status === 'despacho_interno' ? <span className="adm-insignia">Lo entrega el equipo propio</span> : null}
        {whatsappFallo ? <span className="adm-insignia adm-insignia-aviso">WhatsApp falló</span> : null}
        {reembolsoPendiente ? <span className="adm-insignia adm-insignia-aviso">Reembolso pendiente</span> : null}
        {impresionManual ? <span className="adm-insignia adm-insignia-aviso">Imprimir a mano</span> : null}
      </div>
      {impresionManual ? (
        <p className="adm-aviso" role="status">
          {impresionManual}
        </p>
      ) : null}
      {reembolsoPendiente ? (
        <p className="adm-aviso" role="status">
          {reembolsoPendiente} Izao no hace el reembolso: hazlo en el proveedor y deja una nota con el comprobante.
        </p>
      ) : null}
      <p className="adm-suave">
        {p.country_code} · {ETIQUETA_METODO_PAGO[p.payment_method] ?? p.payment_method} · creado {fecha.format(new Date(p.created_at))}
      </p>

      <section className="adm-form-ancho" aria-labelledby="h-acciones">
        <h2 id="h-acciones">Acciones</h2>
        <div className="adm-acciones">
          {puedeReintentar ? (
            <AccionSimple
              etiqueta="Reintentar envío a MasterShop"
              confirmacion={`Se enviará el pedido ${p.number} a MasterShop con la dirección y los productos actuales (${dinero(p.total_customer, p.currency_code)}${p.payment_method === 'cod' ? `, cobrar al entregar ${dinero(p.cod_collect_amount, p.currency_code)}` : ''}). ¿Los revisaste?`}
              etiquetaConfirmar="Sí, enviar a MasterShop"
              accion={reintentarEnvio.bind(null, p.id)}
              deshabilitada={!reintentoValido}
              motivo="Solo disponible con el pedido pagado, con abono pagado o con error de transportadora."
            />
          ) : null}
          {p.status === 'despacho_interno' && puede(admin.rol, 'pedidos.entregar_interno') ? (
            <AccionSimple
              etiqueta="Marcar entregado"
              secundaria={false}
              confirmacion={`¿El mensajero ya entregó el pedido ${p.number}${p.payment_method === 'cod' ? ` y cobró ${dinero(p.cod_collect_amount, p.currency_code)}` : ''}?`}
              etiquetaConfirmar="Sí, fue entregado"
              accion={marcarEntregadoInterno.bind(null, p.id)}
            />
          ) : null}
          {puedeReimprimir ? (
            <AccionSimple
              etiqueta={hayImpresionEtiqueta ? 'Reimprimir etiqueta' : 'Imprimir etiqueta'}
              accion={reimprimirEtiqueta.bind(null, p.id)}
              deshabilitada={!hayEtiqueta}
              motivo="La etiqueta todavía no está disponible."
            />
          ) : null}
        </div>
        {puedeMarcarPagado ? (
          <AccionConTexto
            etiqueta="Marcar como pagado"
            advertencia="Confirma que recibiste el dinero de este pedido. Se descuenta el stock y el pedido pasa a envío. No se puede deshacer."
            etiquetaCampo="Referencia del pago (transferencia, recibo)"
            etiquetaConfirmar="Sí, marcar como pagado"
            maximo={200}
            accion={marcarPagado.bind(null, p.id)}
          />
        ) : null}
        {puedeCancelar ? (
          <AccionConTexto
            etiqueta="Cancelar pedido"
            advertencia={advertenciaCancelar(p, d.pagos)}
            etiquetaCampo="Motivo de la cancelación"
            etiquetaConfirmar="Sí, cancelar el pedido"
            peligro
            accion={cancelarPedido.bind(null, p.id)}
          />
        ) : null}
        {!puede(admin.rol, 'pedidos.cancelar') ? (
          <p className="adm-suave adm-chico">Cancelar y marcar como pagado los hace un administrador.</p>
        ) : null}
      </section>

      {puede(admin.rol, 'pedidos.cambiar_estado') ? (
        <section className="adm-form-ancho" aria-labelledby="h-estado">
          <h2 id="h-estado">Cambiar estado</h2>
          <CambiarEstadoPedido
            opciones={destinosCorreccion({
              status: p.status,
              contraEntrega: p.payment_method === 'cod',
              confirmado: p.paid_at !== null || Boolean(d.envio?.tracking_code),
            }).map((valor) => ({ valor, etiqueta: ETIQUETA_ESTADO_PEDIDO[valor] ?? valor }))}
            accion={cambiarEstado.bind(null, p.id)}
          />
        </section>
      ) : null}

      {d.envio ? (
        <section className="adm-form-ancho" aria-labelledby="h-envio">
          <h2 id="h-envio">Envío</h2>
          <p>
            {d.envio.carrier_name ?? 'Transportadora por asignar'}
            {d.envio.provider_status_name ? ` · ${d.envio.provider_status_name}` : ''}
            {d.envio.tracking_code ? ` · guía ${d.envio.tracking_code}` : ''}
          </p>
          <p className="adm-suave adm-chico">
            Etiqueta {d.envio.etiqueta_lista ? 'descargada' : urlEtiqueta ? 'disponible en MasterShop (el agente la descarga al imprimir)' : 'aún no disponible'}.
          </p>
          {urlEtiqueta ? (
            <p>
              <a href={urlEtiqueta} target="_blank" rel="noopener noreferrer">
                Abrir etiqueta en MasterShop
              </a>
            </p>
          ) : null}
          {d.impresiones.length > 0 ? (
            <ul>
              {d.impresiones.map((i) => (
                <li key={i.id}>
                  {ETIQUETA_TIPO_IMPRESION[i.type] ?? i.type} · {ETIQUETA_IMPRESION[i.status] ?? i.status} ·{' '}
                  {i.requested_by === 'auto' ? 'automática' : 'reimpresión del panel'}
                  <span className="adm-suave adm-chico"> {fecha.format(new Date(i.created_at))}</span>
                  {i.status === 'failed' && i.error ? <span className="adm-suave adm-chico"> · {i.error}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {porConfirmar ? (
        <section className="adm-form-ancho" aria-labelledby="h-cobro">
          <h2 id="h-cobro">Confirmar contra entrega</h2>
          <p>
            Total {dinero(p.total_customer, p.currency_code)} · {ETIQUETA_GESTION[p.wa_follow_up]}
            {p.wa_follow_up_at ? <span className="adm-suave adm-chico"> desde {fecha.format(new Date(p.wa_follow_up_at))}</span> : null}
          </p>
          <ConfirmacionContraEntrega
            total={String(p.total_customer)}
            abonoSugerido={toDecimalString(money(BigInt(p.cod_deposit_amount), p.currency_code as CurrencyCode))}
            moneda={p.currency_code as CurrencyCode}
            gestion={p.wa_follow_up}
            enlaceWhatsapp={contacto ? `${contacto.whatsapp}?text=${encodeURIComponent(mensajeAsesor)}` : null}
            puedeConfirmar={puede(admin.rol, 'pedidos.confirmar_abono')}
            puedeReenviar={puede(admin.rol, 'pedidos.reenviar_cobro')}
            puedeGestionar={puede(admin.rol, 'pedidos.gestion')}
            confirmar={confirmarAbono.bind(null, p.id)}
            reenviar={reenviarCobro.bind(null, p.id)}
            cambiarGestion={cambiarGestion.bind(null, p.id)}
          />
        </section>
      ) : null}

      <div className="adm-ped-datos">
        <section className="adm-ped-tarjeta" aria-labelledby="h-cliente">
          <h2 id="h-cliente">Cliente</h2>
          <table className="adm-ped-ficha">
            <caption className="adm-visualmente-oculto">Datos del cliente</caption>
            <tbody>
              <tr>
                <th scope="row">Nombre</th>
                <td>
                  <strong>
                    {p.contact_first_name} {p.contact_last_name}
                  </strong>
                </td>
              </tr>
              <tr>
                <th scope="row">Documento</th>
                <td>{documento || <span className="adm-suave">—</span>}</td>
              </tr>
              <tr>
                <th scope="row">Teléfono</th>
                <td>
                  {contacto ? (
                    <>
                      {p.contact_phone_e164}
                      <span className="adm-ped-enlaces">
                        <a href={contacto.whatsapp} target="_blank" rel="noopener noreferrer">
                          WhatsApp
                        </a>
                        <a href={contacto.tel}>Llamar</a>
                      </span>
                    </>
                  ) : (
                    p.contact_phone_e164 || <span className="adm-suave">Sin teléfono</span>
                  )}
                </td>
              </tr>
              <tr>
                <th scope="row">Correo</th>
                <td>{p.contact_email ? <a href={`mailto:${p.contact_email}`}>{p.contact_email}</a> : <span className="adm-suave">Sin correo</span>}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="adm-ped-tarjeta" aria-labelledby="h-direccion">
          <h2 id="h-direccion">Dirección de envío</h2>
          {p.shipping_address1 ? (
            <table className="adm-ped-ficha">
              <caption className="adm-visualmente-oculto">Datos de la dirección</caption>
              <tbody>
                <tr>
                  <th scope="row">Dirección</th>
                  <td>
                    {p.shipping_address1}
                    {p.shipping_address2 ? `, ${p.shipping_address2}` : ''}
                  </td>
                </tr>
                {p.shipping_district ? (
                  <tr>
                    <th scope="row">Barrio / sector</th>
                    <td>{p.shipping_district}</td>
                  </tr>
                ) : null}
                <tr>
                  <th scope="row">Ciudad</th>
                  <td>{[p.shipping_city_name, p.shipping_region_name].filter(Boolean).join(', ') || '—'}</td>
                </tr>
                <tr>
                  <th scope="row">País</th>
                  <td>
                    {PAIS[p.country_code] ?? p.country_code}
                    {p.shipping_zip ? ` · CP ${p.shipping_zip}` : ''}
                  </td>
                </tr>
                {p.shipping_notes ? (
                  <tr>
                    <th scope="row">Observaciones</th>
                    <td>{p.shipping_notes}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          ) : (
            <p className="adm-vacio">Sin dirección.</p>
          )}
          {editaDireccion ? (
            <EditarDireccionPedido
              version={p.updated_at}
              regiones={regionesEdicion}
              etiquetaRegion={p.country_code === 'EC' ? 'Provincia' : 'Departamento'}
              ciudades={ciudadesVenta.bind(null, paginaPais)}
              inicial={{
                contact_first_name: p.contact_first_name ?? '',
                contact_last_name: p.contact_last_name ?? '',
                contact_phone: p.contact_phone_e164 ?? '',
                contact_email: p.contact_email ?? '',
                shipping_region_id: p.shipping_region_id ?? '',
                shipping_city_id: p.shipping_city_id ?? '',
                shipping_district: p.shipping_district ?? '',
                shipping_address1: p.shipping_address1 ?? '',
                shipping_address2: p.shipping_address2 ?? '',
                shipping_notes: p.shipping_notes ?? '',
              }}
              guardar={guardarDireccion.bind(null, p.id)}
            />
          ) : null}
        </section>
      </div>

      <section aria-labelledby="h-productos">
        <h2 id="h-productos">Productos</h2>
        {editaProductos ? (
          <EditarProductosPedido
            version={p.updated_at}
            productos={productosEdicion}
            iniciales={d.items.map((i) => ({
              variant_id: i.variant_id!,
              texto: `${i.name_snapshot}${i.variant_label ? ` · ${i.variant_label}` : ''}${i.sku ? ` (${i.sku})` : ''}`,
              precio: dinero(i.unit_price, p.currency_code),
              cantidad: i.quantity,
            }))}
            previsualizar={previsualizarProductos.bind(null, p.id)}
            guardar={guardarProductos.bind(null, p.id)}
          />
        ) : null}
        {d.items.length === 0 ? (
          <p className="adm-vacio">El pedido no tiene productos.</p>
        ) : (
          <div className="adm-tabla-caja">
            <table className="adm-tabla adm-tabla-apilada adm-ped-productos">
              <caption className="adm-suave">
                {d.items.reduce((n, i) => n + i.quantity, 0)} unidad(es) · valores en {p.currency_code}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Producto</th>
                  <th scope="col">SKU</th>
                  <th scope="col" className="adm-num">Cant.</th>
                  <th scope="col" className="adm-num">Precio unitario</th>
                  <th scope="col" className="adm-num">Total línea</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <div className="adm-ped-prod">
                        {i.imagen ? (
                          <FotoProductoPedido miniatura={i.imagen} grande={i.imagen_grande ?? i.imagen} nombre={i.name_snapshot} />
                        ) : (
                          <span className="adm-ped-foto" aria-hidden="true" />
                        )}
                        <span>
                          <strong>{i.name_snapshot}</strong>
                          {i.variant_label ? <span className="adm-suave adm-chico"> {i.variant_label}</span> : null}
                        </span>
                      </div>
                    </td>
                    <td data-etiqueta="SKU" className="adm-suave">{i.sku ?? '—'}</td>
                    <td data-etiqueta="Cantidad" className="adm-num">{i.quantity}</td>
                    <td data-etiqueta="Precio unitario" className="adm-num">{dinero(i.unit_price, p.currency_code)}</td>
                    <td data-etiqueta="Total línea" className="adm-num">
                      <strong>{dinero(i.unit_price * i.quantity - i.line_discount, p.currency_code)}</strong>
                      {i.line_discount > 0 ? <span className="adm-suave adm-chico"> (desc. −{dinero(i.line_discount, p.currency_code)})</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="adm-form-ancho" aria-labelledby="h-resumen">
        <h2 id="h-resumen">Pago y totales</h2>
        <p>
          Método: {ETIQUETA_METODO_PAGO[p.payment_method] ?? p.payment_method}
          {p.payment_method === 'cod' && !porConfirmar ? (
            <>
              {' '}
              · abono {dinero(p.cod_deposit_amount, p.currency_code)} · a recaudar al entregar {dinero(p.cod_collect_amount, p.currency_code)}
            </>
          ) : null}
        </p>
        <p>
          Subtotal {dinero(p.subtotal, p.currency_code)}
          {p.discount_amount > 0 ? ` · descuento −${dinero(p.discount_amount, p.currency_code)}` : ''}
          {p.financing_surcharge_amount > 0 ? ` · recargo ${dinero(p.financing_surcharge_amount, p.currency_code)}` : ''} ·{' '}
          <strong>Total {dinero(p.total_customer, p.currency_code)}</strong>
        </p>
        {p.shipping_cost_real !== null && p.shipping_cost_real > 0 ? (
          <p className="adm-suave adm-chico">Costo real del envío (transportadora): {dinero(p.shipping_cost_real, p.currency_code)}. No se cobra aparte al cliente.</p>
        ) : null}
      </section>

      <section aria-labelledby="h-pagos">
        <h2 id="h-pagos">Pagos</h2>
        {d.pagos.length === 0 ? (
          <p className="adm-vacio">Aún no hay intentos de pago.</p>
        ) : (
          <div className="adm-tabla-caja">
            <table className="adm-tabla adm-tabla-apilada">
              <caption className="adm-suave">Intentos de pago del pedido</caption>
              <thead>
                <tr>
                  <th scope="col">Referencia</th>
                  <th scope="col">Proveedor</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Valor</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Fecha</th>
                </tr>
              </thead>
              <tbody>
                {d.pagos.map((x) => (
                  <tr key={x.id}>
                    <td className="adm-suave">{x.provider_reference ?? '—'}</td>
                    <td data-etiqueta="Proveedor">{x.provider}</td>
                    <td data-etiqueta="Tipo">{x.purpose === 'cod_deposit' ? 'Abono' : x.purpose === 'full' ? 'Completo' : 'Financiación'}</td>
                    <td data-etiqueta="Valor">{dinero(x.amount, p.currency_code)}</td>
                    <td data-etiqueta="Estado">{x.status}</td>
                    <td data-etiqueta="Fecha" className="adm-suave">{fecha.format(new Date(x.created_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="h-wa">
        <h2 id="h-wa">Mensajes de WhatsApp</h2>
        {d.mensajes.length === 0 ? (
          <p className="adm-vacio">No se han enviado mensajes de este pedido.</p>
        ) : (
          <div className="adm-tabla-caja">
            <table className="adm-tabla adm-tabla-apilada">
              <caption className="adm-suave">Mensajes enviados por plantilla</caption>
              <thead>
                <tr>
                  <th scope="col">Plantilla</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Programado</th>
                  <th scope="col">Enviado</th>
                </tr>
              </thead>
              <tbody>
                {d.mensajes.map((m) => (
                  <tr key={m.id}>
                    <td>
                      {m.whatsapp_templates
                        ? `${ETIQUETA_CLAVE[m.whatsapp_templates.key as ClavePlantilla] ?? m.whatsapp_templates.key} (v${m.whatsapp_templates.version})`
                        : '—'}
                    </td>
                    <td data-etiqueta="Estado">
                      <span className={m.status === 'failed' ? 'adm-insignia adm-insignia-aviso' : 'adm-insignia'}>
                        {ETIQUETA_MENSAJE[m.status] ?? m.status}
                      </span>
                      {m.status === 'failed' && m.error_code ? <span className="adm-suave adm-chico"> código {m.error_code}</span> : null}
                    </td>
                    <td data-etiqueta="Programado" className="adm-suave">{m.scheduled_for ? fecha.format(new Date(m.scheduled_for)) : '—'}</td>
                    <td data-etiqueta="Enviado" className="adm-suave">{m.sent_at ? fecha.format(new Date(m.sent_at)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {puede(admin.rol, 'pedidos.nota') ? (
        <section aria-labelledby="h-notas">
          <h2 id="h-notas">Notas internas</h2>
          {notas.length === 0 ? <p className="adm-vacio">Aún no hay notas. Escribe la primera.</p> : null}
          <ul>
            {notas.map((n) => (
              <li key={n.id}>
                {n.nota}{' '}
                <span className="adm-suave adm-chico">
                  {fecha.format(new Date(n.created_at))} · {n.actor.startsWith('admin:') ? 'panel' : n.actor}
                </span>
              </li>
            ))}
          </ul>
          <FormularioNota accion={agregarNota.bind(null, p.id)} />
        </section>
      ) : null}

      <section aria-labelledby="h-linea">
        <h2 id="h-linea">Línea de tiempo</h2>
        {d.eventos.length === 0 ? (
          <p className="adm-vacio">Sin eventos todavía.</p>
        ) : (
          <ol>
            {d.eventos.map((e) => (
              <li key={e.id}>
                <strong>{ETIQUETA_EVENTO[e.type] ?? e.type}</strong>
                {e.motivo_alerta ? `: ${ETIQUETA_ALERTA[e.motivo_alerta] ?? e.motivo_alerta}` : ''}
                {e.from_status || e.to_status
                  ? `: ${ETIQUETA_ESTADO_PEDIDO[e.from_status ?? ''] ?? e.from_status ?? '—'} → ${ETIQUETA_ESTADO_PEDIDO[e.to_status ?? ''] ?? e.to_status ?? '—'}`
                  : ''}{' '}
                <span className="adm-suave adm-chico">
                  {fecha.format(new Date(e.created_at))} · {e.actor.startsWith('admin:') ? 'panel' : e.actor}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
