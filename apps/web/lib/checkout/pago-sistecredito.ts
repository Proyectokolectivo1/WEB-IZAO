/**
 * Transacción de Sistecrédito para un pedido `sistecredito` (§12.4, D-066). Puro sobre `FuentePagosSistecredito`.
 * Se llama cuando el cliente pulsa «Continuar con Sistecrédito» porque la URL de pago es de un solo uso y vive
 * ~15 minutos: cada intento crea una transacción nueva (`invoice` distinto) y redirige enseguida.
 * - El monto es `total_customer` (subtotal + recargo, sin descuento), fijado por el servidor.
 * - La fila `payments` se registra ANTES de llamar a la pasarela y el `_id` se guarda apenas llega, así el webhook y
 *   la conciliación siempre encuentran el pago.
 * - La pasarela responde primero sin URL: se consulta cada segundo hasta que aparezca.
 */
import { transicionar, type OrderStatus, type OrderStatusEvent } from '@izao/core/order-state';
import type { CurrencyCode } from '@izao/core/money';
import type { PaymentStatus } from '@izao/core/contracts';
import {
  ErrorSistecredito,
  autenticacionSistecredito,
  construirTransaccionSistecredito,
  crearClienteSistecredito,
  referenciaSistecredito,
  type ClienteSistecredito,
  type SistecreditoCredentials,
  type TransaccionSistecredito,
} from '@izao/sistecredito';
import type { PedidoAddiParaPago } from './pago-addi';
import type { MotivoSinPago, PagoListo } from './pago-wompi';

export type PedidoSistecreditoParaPago = PedidoAddiParaPago;

export interface IntentoSistecredito {
  id: string;
  status: PaymentStatus;
  provider_reference: string | null;
  checkout_url: string | null;
  created_at: Date;
}

export interface FuentePagosSistecredito {
  pedidoPorId(id: string): Promise<PedidoSistecreditoParaPago | null>;
  /** Pagos de Sistecrédito del pedido, del más antiguo al más reciente. */
  intentos(orderId: string): Promise<IntentoSistecredito[]>;
  credenciales(): Promise<SistecreditoCredentials | null>;
  insertarIntento(n: {
    order_id: string;
    amount: bigint;
    currency_code: CurrencyCode;
    provider_reference: string;
    expires_at: Date;
  }): Promise<{ ok: true; intento: IntentoSistecredito } | { ok: false }>;
  completarIntento(
    id: string,
    c: { status: 'created' | 'declined' | 'error'; checkout_url: string | null; transaction_id: string | null; error: string | null },
  ): Promise<void>;
  aplicarTransicion(orderId: string, evento: OrderStatusEvent): Promise<boolean>;
}

export interface OpcionesPagoSistecredito {
  ahora: Date;
  /** Origen público del sitio, https (`SITE_URL`). */
  urlSitio: string;
  margenMs?: number;
  /** Solo pruebas. */
  cliente?: (c: SistecreditoCredentials) => ClienteSistecredito;
  esperar?: (ms: number) => Promise<void>;
  recalcularMetricas?: (orderId: string) => Promise<void>;
}

export type MotivoSinPagoSistecredito =
  | MotivoSinPago
  | 'datos_cliente'
  | 'rechazado_entidad'
  | 'solicitud_en_proceso'
  | 'monto_minimo'
  | 'entidad_no_disponible';

export type ResultadoPagoSistecredito =
  | { ok: true; reutilizado: boolean; pago: PagoListo }
  | { ok: false; motivo: MotivoSinPagoSistecredito };

const COBRABLES: ReadonlySet<OrderStatus> = new Set<OrderStatus>(['pendiente_pago', 'pago_rechazado']);
const PAGADOS: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'pagado',
  'despacho_interno',
  'enviado_transportadora',
  'error_transportadora',
  'en_preparacion',
  'en_transito',
  'entregado',
  'devuelto',
  'reclamacion',
]);
/** Sin URL y reciente: otra petición la está creando. */
const EN_CURSO_MS = 30_000;
/** Doble clic: la URL recién creada se entrega otra vez. */
const REUSO_MS = 10_000;
const CONSULTAS = 8;
const PAUSA_MS = 1_000;
const EN_PROCESO = new Set(['Started', 'PendingForPaymentMethod', 'Pending']);

export async function prepararPagoSistecredito(
  fuente: FuentePagosSistecredito,
  pedido: PedidoSistecreditoParaPago,
  o: OpcionesPagoSistecredito,
): Promise<ResultadoPagoSistecredito> {
  const sitio = o.urlSitio.replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/]+$/.test(sitio)) throw new RangeError('SITE_URL debe ser un origen https.');
  if (pedido.payment_method !== 'sistecredito' || pedido.currency_code !== 'COP' || pedido.country_code !== 'CO') {
    return { ok: false, motivo: 'metodo' };
  }
  if (PAGADOS.has(pedido.status)) return { ok: false, motivo: 'pagado' };
  const intentos = await fuente.intentos(pedido.id);
  if (intentos.some((i) => i.status === 'approved')) return { ok: false, motivo: 'pagado' };
  if (!COBRABLES.has(pedido.status)) return { ok: false, motivo: 'estado' };

  const vence = pedido.stock_reserved_until;
  if (!vence || vence.getTime() <= o.ahora.getTime() + (o.margenMs ?? 120_000)) return { ok: false, motivo: 'vencido' };

  const actual = intentos.at(-1);
  if (pedido.status === 'pendiente_pago' && actual && (actual.status === 'created' || actual.status === 'pending')) {
    const edad = o.ahora.getTime() - actual.created_at.getTime();
    if (actual.checkout_url && actual.provider_reference && edad < REUSO_MS) {
      return { ok: true, reutilizado: true, pago: { checkout_url: actual.checkout_url, expires_at: vence, reference: actual.provider_reference } };
    }
    if (!actual.checkout_url && edad < EN_CURSO_MS) return { ok: false, motivo: 'conflicto' };
  }

  const creds = await fuente.credenciales();
  if (!creds) return { ok: false, motivo: 'sin_credenciales' };

  const referencia = referenciaSistecredito(pedido.number, intentos.length + 1);
  const transaccion = construirTransaccionSistecredito(pedido, {
    referencia,
    urlRetorno: `${sitio}/${pedido.country_code.toLowerCase()}/pedido/${pedido.public_token}`,
    urlConfirmacion: `${sitio}/api/webhooks/sistecredito`,
    autenticacion: autenticacionSistecredito(creds.applicationToken, referencia),
  });
  if (!transaccion.ok) return { ok: false, motivo: 'datos_cliente' };

  const transicion = async (from: OrderStatus, to: OrderStatus, motivo: string): Promise<boolean> => {
    const t = transicionar({ from, to, actor: 'system', payload: { motivo, reference: referencia } });
    const aplicada = t.ok && (await fuente.aplicarTransicion(pedido.id, t.event));
    if (aplicada && o.recalcularMetricas) {
      try {
        await o.recalcularMetricas(pedido.id);
      } catch (e) {
        console.error(`[checkout] metrics.recompute_day no encolado: ${e instanceof Error ? e.name : 'error'}`);
      }
    }
    return aplicada;
  };

  if (pedido.status === 'pago_rechazado' && !(await transicion('pago_rechazado', 'pendiente_pago', 'reintento_pago'))) {
    return { ok: false, motivo: 'conflicto' };
  }
  const ins = await fuente.insertarIntento({
    order_id: pedido.id,
    amount: pedido.total_customer,
    currency_code: pedido.currency_code,
    provider_reference: referencia,
    expires_at: vence,
  });
  if (!ins.ok) return { ok: false, motivo: 'conflicto' };
  const id = ins.intento.id;

  const cliente = (o.cliente ?? ((c: SistecreditoCredentials) => crearClienteSistecredito({ credenciales: c })))(creds);
  const esperar = o.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const guardar = (t: TransaccionSistecredito, status: 'created' | 'declined') =>
    fuente.completarIntento(id, {
      status,
      checkout_url: t.urlPago,
      transaction_id: t.id,
      error: status === 'declined' ? (t.codigoRespuesta ?? t.estado) : null,
    });

  try {
    let t = await cliente.crearTransaccion(transaccion.cuerpo);
    await guardar(t, 'created');
    for (let n = 0; n < CONSULTAS && !t.urlPago && EN_PROCESO.has(t.estado); n += 1) {
      await esperar(PAUSA_MS);
      t = await cliente.consultarTransaccion(t.id);
    }
    if (t.estado === 'Approved') return { ok: false, motivo: 'pagado' };
    if (EN_PROCESO.has(t.estado)) {
      if (!t.urlPago) return { ok: false, motivo: 'entidad_no_disponible' };
      await guardar(t, 'created');
      return { ok: true, reutilizado: false, pago: { checkout_url: t.urlPago, expires_at: vence, reference: referencia } };
    }
    await guardar(t, 'declined');
    // 801: ya hay una solicitud en curso para esta persona; 802: valor menor al mínimo del crédito.
    if (t.codigoRespuesta === '801') return { ok: false, motivo: 'solicitud_en_proceso' };
    await transicion('pendiente_pago', 'pago_rechazado', 'sistecredito_rechazo');
    return { ok: false, motivo: t.codigoRespuesta === '802' ? 'monto_minimo' : 'rechazado_entidad' };
  } catch (e) {
    const codigo = e instanceof ErrorSistecredito ? e.codigo : 'RED';
    await fuente.completarIntento(id, { status: 'error', checkout_url: null, transaction_id: null, error: codigo });
    console.error(`[checkout] transacción de Sistecrédito no creada: ${e instanceof ErrorSistecredito ? e.message : codigo}`);
    switch (codigo) {
      case 'CREDENCIALES':
        return { ok: false, motivo: 'sin_credenciales' };
      case 'DOCUMENTO':
        return { ok: false, motivo: 'datos_cliente' };
      case 'FACTURA_EN_USO':
        return { ok: false, motivo: 'conflicto' };
      default:
        return { ok: false, motivo: 'entidad_no_disponible' };
    }
  }
}
