/**
 * Aprobación de un pago completo (Wompi `full` o financiación Addi/Sistecrédito) compartida por los jobs de la
 * cola `pagos`. Un solo lugar decide qué pasa con el pedido cuando llega un aprobado:
 * - `pendiente_pago` / `pago_rechazado` → confirma stock → (`pago_rechazado → pendiente_pago`) → `pagado` →
 *   confirma canje y encola la transportadora.
 * - `pagado` (reentrega o reintento tras falla parcial) → repite los pasos idempotentes.
 * - `expirado` (pago tardío): con `reactivarExpirado` (Wompi, D-059) se vuelve a reservar y confirmar el stock →
 *   `expirado → pagado` con alerta `pago_tardio_reactivado` y se despacha; sin stock → `requiere_reembolso` con
 *   alerta `pago_tardio_sin_stock`. Sin la opción (financiación, D-040) → `requiere_reembolso` con alerta `pago_tardio`.
 * - `cancelado` (terminal, §16; `cancelar_pedido` ya devolvió el stock, D-035) → nunca se vuelve a reservar stock
 *   ni se despacha: reentrega del aprobado que ya pagó el pedido → `sin_cambio`; aprobado nuevo → alerta
 *   `pago_tras_cancelacion` para que el admin reembolse (`pagoSobreCancelado`, D-037).
 * - Otro pago aprobado del mismo propósito → alerta `pago_duplicado`, sin transición.
 * Las transiciones las hace `paso` del job (siempre `transicionar` + `aplicarTransicion` condicional).
 */
import type { OrderStatus } from '@izao/core/order-state';
import type { FuentePagosWorker, PagoFila, PedidoFila } from './fuente.js';

export class ErrorReintentable extends Error {
  constructor(motivo: string, job = 'wompi.transaccion') {
    super(`${job}: ${motivo}`);
    this.name = 'ErrorReintentable';
  }
}

export type AccionPago =
  | 'pagado'
  | 'abono_pagado'
  | 'ya_pagado'
  | 'pago_rechazado'
  | 'sin_cambio'
  | 'requiere_reembolso'
  | 'pago_tras_cancelacion'
  | 'pago_duplicado'
  | 'sin_stock'
  | 'monto_no_coincide'
  | 'pago_no_encontrado'
  | 'pedido_no_encontrado'
  | 'transaccion_inexistente'
  | 'proposito_no_soportado'
  | 'solicitud_distinta'
  | 'estado_inesperado';

export interface ResultadoJob {
  accion: AccionPago;
  order_id: string | null;
}

export type Paso = (from: OrderStatus, to: OrderStatus, extra?: { paid_at?: Date }) => Promise<void>;
export type Terminar = (accion: AccionPago, orderId: string | null, ok: boolean) => Promise<ResultadoJob>;

export interface DepsAprobacion {
  fuente: Pick<FuentePagosWorker, 'pagosDelPedido' | 'confirmarStock' | 'confirmarCanje' | 'registrarAlerta'>;
  /** Encola `carrier.create` (idempotente por pedido). */
  encolarTransportadora: (orderId: string) => Promise<void>;
}

/** Estados posteriores al pago: el pedido ya avanzó y no hay nada que hacer. */
export const DESPUES_DEL_PAGO: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'despacho_interno',
  'enviado_transportadora',
  'error_transportadora',
  'en_preparacion',
  'en_transito',
  'entregado',
  'devuelto',
  'reclamacion',
]);

/** `true` si ya hay otro pago aprobado del mismo propósito (se alerta y no se transiciona). */
export async function duplicado(
  deps: DepsAprobacion,
  pedido: PedidoFila,
  pago: PagoFila,
  ref: Record<string, string>,
): Promise<boolean> {
  const pagos = await deps.fuente.pagosDelPedido(pedido.id);
  if (!pagos.some((p) => p.id !== pago.id && p.purpose === pago.purpose && p.status === 'approved')) return false;
  await deps.fuente.registrarAlerta(pedido.id, 'pago_duplicado', ref);
  return true;
}

/** Canje confirmado y transportadora encolada: idempotentes, se repiten en cada reentrega. */
export async function despuesDePagar(deps: DepsAprobacion, pedido: PedidoFila, ref: Record<string, string>): Promise<void> {
  const canje = await deps.fuente.confirmarCanje(pedido.id);
  if (canje.ok && canje.advertencia === 'limite_superado') {
    await deps.fuente.registrarAlerta(pedido.id, 'limite_canje_superado', ref);
  }
  await deps.encolarTransportadora(pedido.id);
}

/**
 * Aprobado sobre un pedido `cancelado`. `pago.status` es el leído **antes** de este job: `approved` = reentrega del
 * pago que ya se aplicó (el pedido se pagó y luego se canceló) → nada que hacer. Otro → dinero nuevo sobre un
 * pedido cerrado: alerta para reembolsar. En ningún caso se toca el stock (ya devuelto) ni la transportadora.
 */
export async function pagoSobreCancelado(
  deps: Pick<DepsAprobacion, 'fuente'>,
  pedido: PedidoFila,
  pago: PagoFila,
  ref: Record<string, string>,
  terminar: Terminar,
): Promise<ResultadoJob> {
  if (pago.status === 'approved') return terminar('sin_cambio', pedido.id, true);
  await deps.fuente.registrarAlerta(pedido.id, 'pago_tras_cancelacion', ref);
  return terminar('pago_tras_cancelacion', pedido.id, true);
}

export interface OpcionesAprobacion {
  /** Pago tardío sobre `expirado`: reactivar si hay stock (D-059) en vez de ir directo a `requiere_reembolso`. */
  reactivarExpirado?: boolean;
}

export async function aprobarPagoCompleto(
  deps: DepsAprobacion,
  pedido: PedidoFila,
  pago: PagoFila,
  ref: Record<string, string>,
  paso: Paso,
  terminar: Terminar,
  ahora: Date,
  opciones: OpcionesAprobacion = {},
): Promise<ResultadoJob> {
  const { fuente } = deps;
  if (await duplicado(deps, pedido, pago, ref)) return terminar('pago_duplicado', pedido.id, false);

  switch (pedido.status) {
    case 'pendiente_pago':
    case 'pago_rechazado': {
      const stock = await fuente.confirmarStock(pedido.id);
      if (!stock.ok) {
        await fuente.registrarAlerta(pedido.id, 'sin_stock_al_aprobar', ref);
        return terminar('sin_stock', pedido.id, false);
      }
      if (pedido.status === 'pago_rechazado') await paso('pago_rechazado', 'pendiente_pago');
      await paso('pendiente_pago', 'pagado', { paid_at: ahora });
      await despuesDePagar(deps, pedido, ref);
      return terminar('pagado', pedido.id, true);
    }
    case 'pagado': {
      // Reentrega o reintento tras una falla parcial: los pasos siguientes son idempotentes.
      const stock = await fuente.confirmarStock(pedido.id);
      if (!stock.ok) {
        await fuente.registrarAlerta(pedido.id, 'sin_stock_al_aprobar', ref);
        return terminar('sin_stock', pedido.id, false);
      }
      await despuesDePagar(deps, pedido, ref);
      return terminar('ya_pagado', pedido.id, true);
    }
    case 'expirado': {
      if (!opciones.reactivarExpirado) {
        await paso('expirado', 'requiere_reembolso');
        await fuente.registrarAlerta(pedido.id, 'pago_tardio', ref);
        return terminar('requiere_reembolso', pedido.id, true);
      }
      // `confirmar_stock` vuelve a reservar (todo o nada) si el barrido ya liberó el stock.
      const stock = await fuente.confirmarStock(pedido.id);
      if (!stock.ok) {
        await paso('expirado', 'requiere_reembolso');
        await fuente.registrarAlerta(pedido.id, 'pago_tardio_sin_stock', ref);
        return terminar('requiere_reembolso', pedido.id, true);
      }
      await paso('expirado', 'pagado', { paid_at: ahora });
      await fuente.registrarAlerta(pedido.id, 'pago_tardio_reactivado', ref);
      await despuesDePagar(deps, pedido, ref);
      return terminar('pagado', pedido.id, true);
    }
    case 'requiere_reembolso':
      return terminar('sin_cambio', pedido.id, true);
    case 'cancelado':
      return pagoSobreCancelado(deps, pedido, pago, ref, terminar);
    default:
      if (DESPUES_DEL_PAGO.has(pedido.status)) return terminar('ya_pagado', pedido.id, true);
      await fuente.registrarAlerta(pedido.id, 'pago_en_estado_inesperado', { ...ref, estado: pedido.status });
      return terminar('estado_inesperado', pedido.id, false);
  }
}
