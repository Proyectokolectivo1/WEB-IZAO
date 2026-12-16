import 'server-only';
/**
 * Lecturas del módulo de pedidos para el panel: lista paginada y detalle (pedido, pagos, mensajes de WhatsApp y
 * línea de tiempo). Solo lectura; cliente inyectado para poder probarlo.
 */
import { MEDIO_VENTA_MANUAL } from './canales';
import { formatMoney, money, type CurrencyCode } from '@izao/core/money';
import { urlEtiquetaSegura } from '@izao/mastershop';
import type { Cliente } from '../catalogo/taxonomias-servidor';
import { escaparBusqueda, rangoPagina } from '../crud/comun';
import { interpretarBusqueda, rangoFechasUtc, type FiltrosPedido } from './filtros';
import type { GestionWhatsapp } from './cobro';
import { impresionManualDeEventos, type ImpresionManual } from './impresion-manual';

export type FilaPedidoLista = {
  id: string;
  number: string;
  country_code: string;
  currency_code: string;
  status: string;
  payment_method: string;
  total_customer: number;
  shipping_city_name: string | null;
  contact_first_name: string;
  contact_last_name: string;
  contact_phone_e164: string;
  created_at: string;
  wa_follow_up: GestionWhatsapp;
  sale_source: string | null;
  paid_at: string | null;
};

const COLUMNAS_LISTA = 'id, number, country_code, currency_code, status, payment_method, total_customer, shipping_city_name, contact_first_name, contact_last_name, contact_phone_e164, created_at, wa_follow_up, sale_source, paid_at';

/** Pedidos de la lista que ya tienen guía (habilitan la corrección de estado). */
export async function pedidosConGuia(cliente: Cliente, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await cliente.from('shipments').select('order_id, tracking_code').in('order_id', ids);
  if (error) throw new Error(`No se pudieron leer las guías: ${error.message}`);
  return new Set(((data ?? []) as { order_id: string; tracking_code: string | null }[]).filter((f) => f.tracking_code).map((f) => f.order_id));
}

export async function listarPedidos(
  cliente: Cliente,
  f: Pick<FiltrosPedido, 'q' | 'pagina' | 'estado' | 'pais' | 'metodo' | 'desde' | 'hasta'> & Partial<Pick<FiltrosPedido, 'guia' | 'grupo' | 'novedad' | 'gestion' | 'canal'>>,
): Promise<{ filas: FilaPedidoLista[]; total: number }> {
  // Con filtro de guía o novedad se une `shipments` (join interno): solo quedan pedidos con envío.
  const conEnvio = Boolean(f.guia || f.grupo || f.novedad);
  let consulta = cliente
    .from('orders')
    .select(conEnvio ? `${COLUMNAS_LISTA}, shipments!inner(provider_status_name)` : COLUMNAS_LISTA, { count: 'exact' });
  if (f.guia) consulta = consulta.eq('shipments.provider_status_name', f.guia);
  if (f.grupo) consulta = consulta.eq('shipments.provider_status_parent', f.grupo);
  if (f.novedad) consulta = consulta.eq('shipments.has_novelty', true);
  const busqueda = interpretarBusqueda(f.q);
  if (busqueda) consulta = consulta.ilike(busqueda.campo, `%${escaparBusqueda(busqueda.patron)}%`);
  if (f.estado) consulta = consulta.eq('status', f.estado);
  if (f.pais) consulta = consulta.eq('country_code', f.pais);
  if (f.metodo) consulta = consulta.eq('payment_method', f.metodo);
  // La gestión solo tiene sentido en contra entrega por confirmar.
  if (f.gestion) consulta = consulta.eq('wa_follow_up', f.gestion).eq('status', 'esperando_abono').eq('payment_method', 'cod');
  if (f.canal === 'web') consulta = consulta.not('sale_source', 'like', `% / ${MEDIO_VENTA_MANUAL}`);
  else if (f.canal) consulta = consulta.eq('sale_source', `${f.canal} / ${MEDIO_VENTA_MANUAL}`);
  const rango = rangoFechasUtc(f);
  if (rango.desde) consulta = consulta.gte('created_at', rango.desde);
  if (rango.hasta) consulta = consulta.lt('created_at', rango.hasta);
  const [desde, hasta] = rangoPagina(f.pagina);
  const { data, error, count } = await consulta.order('created_at', { ascending: false }).range(desde, hasta);
  if (error) throw new Error(`No se pudieron listar los pedidos: ${error.message}`);
  return { filas: (data ?? []) as never, total: count ?? 0 };
}

export type DetallePedido = {
  pedido: {
    id: string;
    number: string;
    country_code: string;
    currency_code: string;
    status: string;
    payment_method: string;
    contact_first_name: string;
    contact_last_name: string;
    contact_phone_e164: string;
    contact_email: string | null;
    shipping_city_name: string | null;
    shipping_region_name: string | null;
    shipping_address1: string | null;
    shipping_address2: string | null;
    shipping_district: string | null;
    shipping_zip: string | null;
    shipping_notes: string | null;
    document_type: string | null;
    document_number: string | null;
    shipping_cost_real: number | null;
    subtotal: number;
    discount_amount: number;
    financing_surcharge_amount: number;
    total_customer: number;
    cod_deposit_amount: number;
    cod_collect_amount: number;
    wa_follow_up: GestionWhatsapp;
    wa_follow_up_at: string | null;
    alerts: unknown;
    created_at: string;
    paid_at: string | null;
    /** Versión leída: la edición (D-070) la compara para no pisar un cambio simultáneo. */
    updated_at: string;
    shipping_region_id: string | null;
    shipping_city_id: string | null;
  };
  items: { id: string; product_id: string | null; variant_id: string | null; imagen: string | null; imagen_grande: string | null; sku: string | null; name_snapshot: string; variant_label: string | null; quantity: number; unit_price: number; line_discount: number }[];
  pagos: { id: string; provider: string; purpose: string; amount: number; status: string; provider_reference: string | null; created_at: string }[];
  mensajes: {
    id: string;
    status: string;
    error_code: string | null;
    scheduled_for: string | null;
    sent_at: string | null;
    created_at: string;
    whatsapp_templates: { key: string; version: number } | null;
  }[];
  eventos: {
    id: string;
    type: string;
    from_status: string | null;
    to_status: string | null;
    actor: string;
    created_at: string;
    /** Solo trae el texto en las notas internas; en los demás eventos siempre es `null`. */
    nota: string | null;
    /** Solo en eventos `alerta`: el `motivo` (p. ej. `reembolso_manual_pendiente`, D-061); si no, `null`. */
    motivo_alerta: string | null;
  }[];
  envio: {
    /** Ya existe el pedido en MasterShop (`provider_order_id`): no se edita aquí (D-070). */
    en_mastershop: boolean;
    id: string;
    carrier_name: string | null;
    tracking_code: string | null;
    tracking_url: string | null;
    provider_status_name: string | null;
    has_novelty: boolean;
    etiqueta_lista: boolean;
    /** Enlace a la etiqueta en MasterShop (D-051): solo si aún no hay copia local y la URL pasa `urlEtiquetaSegura`. */
    etiqueta_url: string | null;
  } | null;
  impresiones: { id: string; type: string; status: string; requested_by: string; attempts: number; error: string | null; created_at: string; printed_at: string | null }[];
  /** D-062: el flete superó el umbral y la guía no se imprimió sola (flete y umbral en unidad menor); si no, `null`. */
  impresion_manual: ImpresionManual | null;
};

function ok<T>(r: { data: unknown; error: { message: string } | null }, que: string): T {
  if (r.error) throw new Error(`No se pudo leer ${que}.`);
  return (r.data ?? []) as T;
}

function textoDeNota(payload: unknown): string | null {
  const t = (payload as { texto?: unknown } | null)?.texto;
  return typeof t === 'string' ? t : null;
}

function motivoDeAlerta(payload: unknown): string | null {
  const m = (payload as { motivo?: unknown } | null)?.motivo;
  return typeof m === 'string' ? m : null;
}

function envioPublico(f: Record<string, unknown> | undefined): DetallePedido['envio'] {
  if (!f) return null;
  const texto = (v: unknown) => (typeof v === 'string' ? v : null);
  const etiqueta_lista = typeof f.label_local_path === 'string' && f.label_local_path !== '';
  return {
    id: String(f.id),
    en_mastershop: f.provider_order_id !== null && f.provider_order_id !== undefined,
    carrier_name: texto(f.carrier_name),
    tracking_code: texto(f.tracking_code),
    tracking_url: texto(f.tracking_url),
    provider_status_name: texto(f.provider_status_name),
    has_novelty: f.has_novelty === true,
    etiqueta_lista,
    etiqueta_url: etiqueta_lista ? null : urlEtiquetaSegura(f.label_url),
  };
}

/** Detalle completo del pedido. */
export async function obtenerDetallePedido(cliente: Cliente, id: string): Promise<DetallePedido | null> {
  const { data: pedido, error } = await cliente
    .from('orders')
    .select(
      'id, number, country_code, currency_code, status, payment_method, contact_first_name, contact_last_name, contact_phone_e164, contact_email, shipping_city_name, shipping_region_name, shipping_region_id, shipping_city_id, shipping_address1, shipping_address2, shipping_district, shipping_zip, shipping_notes, document_type, document_number, shipping_cost_real, subtotal, discount_amount, financing_surcharge_amount, total_customer, cod_deposit_amount, cod_collect_amount, wa_follow_up, wa_follow_up_at, alerts, created_at, paid_at, updated_at',
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer el pedido.');
  if (!pedido) return null;

  const [items, pagos, mensajes, eventos, envios, impresiones] = await Promise.all([
    cliente
      .from('order_items')
      .select('id, product_id, variant_id, sku, name_snapshot, variant_label, quantity, unit_price, line_discount')
      .eq('order_id', id)
      .order('created_at', { ascending: true }),
    cliente
      .from('payments')
      .select('id, provider, purpose, amount, status, provider_reference, created_at')
      .eq('order_id', id)
      .order('created_at', { ascending: true }),
    cliente
      .from('whatsapp_messages')
      .select('id, status, error_code, scheduled_for, sent_at, created_at, whatsapp_templates(key, version)')
      .eq('order_id', id)
      .order('created_at', { ascending: true }),
    cliente
      .from('order_events')
      .select('id, type, from_status, to_status, actor, created_at, payload')
      .eq('order_id', id)
      .order('created_at', { ascending: true }),
    cliente
      .from('shipments')
      .select('id, provider_order_id, carrier_name, tracking_code, tracking_url, provider_status_name, has_novelty, label_local_path, label_url')
      .eq('order_id', id)
      .limit(1),
    cliente
      .from('print_jobs')
      .select('id, type, status, requested_by, attempts, error, created_at, printed_at')
      .eq('order_id', id)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);
  const items1 = ok<Omit<DetallePedido['items'][number], 'imagen' | 'imagen_grande'>[]>(items, 'los productos');
  // Miniatura: imagen principal del producto (solo lectura; sin imagen, la fila queda con un recuadro vacío).
  const idsProducto = [...new Set(items1.map((i) => i.product_id).filter((x): x is string => Boolean(x)))];
  const imagenDe = new Map<string, string>();
  const imagenGrandeDe = new Map<string, string>();
  if (idsProducto.length > 0) {
    const { data: imgs } = await cliente.from('product_images').select('product_id, media(variants)').in('product_id', idsProducto).eq('role', 'primary');
    for (const i of (imgs ?? []) as unknown as { product_id: string; media: { variants: Record<string, string> } | null }[]) {
      const ruta = i.media?.variants?.['400'];
      if (ruta) {
        imagenDe.set(i.product_id, ruta);
        imagenGrandeDe.set(i.product_id, i.media?.variants?.['800'] ?? i.media?.variants?.['1600'] ?? ruta);
      }
    }
  }
  const eventos1 = ok<(DetallePedido['eventos'][number] & { payload?: unknown })[]>(eventos, 'la línea de tiempo');
  return {
    pedido: pedido as never,
    items: items1.map((i) => ({
      ...i,
      imagen: i.product_id ? (imagenDe.get(i.product_id) ?? null) : null,
      imagen_grande: i.product_id ? (imagenGrandeDe.get(i.product_id) ?? null) : null,
    })),
    pagos: ok(pagos, 'los pagos'),
    mensajes: ok(mensajes, 'los mensajes'),
    eventos: eventos1.map(({ payload, ...e }) => ({
      ...e,
      nota: e.type === 'nota_interna' ? textoDeNota(payload) : null,
      motivo_alerta: e.type === 'alerta' ? motivoDeAlerta(payload) : null,
    })),
    envio: envioPublico(ok<Record<string, unknown>[]>(envios, 'el envío')[0]),
    impresiones: ok(impresiones, 'las impresiones'),
    impresion_manual: impresionManualDeEventos(eventos1),
  };
}

/** Monto en unidad menor a texto con la moneda del pedido. */
export function dinero(monto: number, moneda: string): string {
  if (!Number.isSafeInteger(monto)) return '—';
  return formatMoney(money(BigInt(monto), moneda as CurrencyCode));
}

