/**
 * Job `wompi.transaccion` (cola `pagos`, §12.2). Lo encola el webhook ya verificado; aquí:
 * 1. Reconsulta `GET /v1/transactions/{id}` con la llave privada: nunca se confía en el cuerpo del webhook.
 * 2. Asocia por `reference` (pago completo) o `payment_link_id` (abono).
 * 3. Compara monto y moneda con `payments`; si no coinciden, no aprueba y alerta.
 * 4. Actualiza `payments` (nunca degrada un `approved`) con la comisión estimada.
 * 5. Transiciona el pedido solo con `transicionar` y `aplicarTransicion` condicional al estado leído.
 * 6. Abono de contra entrega (`purpose cod_deposit`, §13.1): `esperando_abono → abono_pagado`, cancela los
 *    recordatorios y el abandono y encola la transportadora. Un rechazo no mueve el pedido (el link admite otro
 *    intento hasta vencer). Abono tardío sobre `abandonado`: se reactiva si hay stock; si no, `requiere_reembolso`.
 *
 * 7. Pago completo tardío sobre `expirado`: se reactiva si hay stock (D-059).
 * La conciliación (`conciliacion.ts`) usa esta misma función con `origen: 'conciliacion'`: no hay fila de
 * `webhook_events` que marcar y el rastro (`origen`) queda en el payload de eventos y alertas.
 *
 * Idempotente: repetirlo con el mismo evento no duplica transiciones ni eventos; confirmar stock y canje son
 * idempotentes en la base y el job de transportadora usa id fijo. Un `ErrorReintentable` deja que BullMQ reintente.
 */
import { transicionar, type JsonValue, type OrderStatus } from '@izao/core/order-state';
import { comisionPasarela } from '@izao/core/pricing';
import {
  ErrorWompi,
  estadoProveedor,
  type ClienteWompi,
  type DatosJobWompi,
  type TransaccionWompi,
  type WompiCredentials,
} from '@izao/wompi';
import {
  DESPUES_DEL_PAGO,
  ErrorReintentable,
  aprobarPagoCompleto,
  despuesDePagar,
  duplicado,
  pagoSobreCancelado,
  type AccionPago,
  type Paso,
  type ResultadoJob,
  type Terminar,
} from './aprobacion.js';
import type { FuentePagosWorker, PagoFila, PedidoFila } from './fuente.js';

export { ErrorReintentable, type AccionPago, type ResultadoJob } from './aprobacion.js';

export interface DepsJobWompi {
  fuente: FuentePagosWorker;
  cliente: (c: WompiCredentials) => ClienteWompi;
  /** Encola `carrier.create` (idempotente por pedido). */
  encolarTransportadora: (orderId: string) => Promise<void>;
  /** Quita los jobs pendientes `cod.recordatorio.*` y `cod.abandono` del pedido (idempotente). */
  cancelarJobsCod: (orderId: string) => Promise<void>;
  ahora?: () => Date;
}

const ACTOR = 'webhook:wompi';

async function consultar(deps: DepsJobWompi, creds: WompiCredentials, id: string): Promise<TransaccionWompi | null> {
  try {
    return await deps.cliente(creds).obtenerTransaccion(id);
  } catch (e) {
    if (e instanceof ErrorWompi && (e.codigo === 'NO_ENCONTRADA' || e.codigo === 'ID_INVALIDO')) return null;
    // Red, 5xx, credenciales mal configuradas o respuesta rara: se reintenta (el admin puede corregir).
    throw new ErrorReintentable(e instanceof ErrorWompi ? e.codigo : 'consulta');
  }
}

export async function procesarTransaccionWompi(datos: DatosJobWompi, deps: DepsJobWompi): Promise<ResultadoJob> {
  const { fuente } = deps;
  const ahora = deps.ahora ?? (() => new Date());

  const creds = await fuente.credencialesWompi();
  if (!creds) throw new ErrorReintentable('sin_credenciales');

  const conciliacion = datos.origen === 'conciliacion';
  const terminar = async (accion: AccionPago, orderId: string | null, ok: boolean): Promise<ResultadoJob> => {
    if (!conciliacion) await fuente.marcarWebhook(datos.event_id, ok ? { ok: true } : { ok: false, error: accion });
    return { accion, order_id: orderId };
  };

  const tx = await consultar(deps, creds, datos.transaction_id);
  if (!tx) return terminar('transaccion_inexistente', null, false);
  const st = estadoProveedor(tx);

  let candidatos = await fuente.pagosPorReferencia(tx.reference);
  if (candidatos.length === 0 && tx.payment_link_id) candidatos = await fuente.pagosPorLink(tx.payment_link_id);
  // Con varias filas de la misma referencia (carrera al crear el intento) se usa la más antigua: mismo pedido y monto.
  const fila = candidatos[0];
  if (!fila) return terminar('pago_no_encontrado', null, false);
  // Copia: lo que sigue decide con el estado leído antes de este job (p. ej. reentrega de un aprobado).
  const pago: PagoFila = { ...fila };
  // La financiación (Addi/Sistecrédito) no pasa por Wompi: se deja sin procesar.
  if (pago.purpose !== 'full' && pago.purpose !== 'cod_deposit') {
    return terminar('proposito_no_soportado', pago.order_id, false);
  }

  const pedido = await fuente.pedido(pago.order_id);
  if (!pedido) return terminar('pedido_no_encontrado', pago.order_id, false);

  const ref: Record<string, string> = {
    payment_id: pago.id,
    reference: tx.reference,
    transaction_id: tx.id,
    ...(conciliacion ? { origen: 'conciliacion' } : {}),
  };
  if ((pago.purpose === 'cod_deposit') !== (pedido.payment_method === 'cod')) {
    await fuente.registrarAlerta(pedido.id, 'proposito_no_coincide', { ...ref, metodo: pedido.payment_method });
    return terminar('estado_inesperado', pedido.id, false);
  }
  if (st.amount !== pago.amount || st.currency_code !== pago.currency_code) {
    await fuente.registrarAlerta(pedido.id, 'monto_no_coincide', {
      ...ref,
      esperado: pago.amount.toString(),
      recibido_centavos: tx.amount_in_cents.toString(),
      moneda: tx.currency,
    });
    return terminar('monto_no_coincide', pedido.id, false);
  }

  if (pago.status === 'approved' && st.status !== 'approved') {
    // Un aprobado no se degrada (p. ej. VOIDED después de APPROVED): lo revisa el admin.
    await fuente.registrarAlerta(pedido.id, `aprobado_luego_${st.status}`, ref);
    return terminar('sin_cambio', pedido.id, true);
  }
  if (pago.status !== st.status || pago.provider_transaction_id !== tx.id) {
    let fee: bigint | null = null;
    if (st.status === 'approved') {
      const cfg = await fuente.comision(pedido.country_code, 'wompi');
      fee = cfg ? comisionPasarela(pago.amount, cfg) : null;
    }
    await fuente.actualizarPago(pago.id, {
      status: st.status,
      provider_transaction_id: tx.id,
      fee_amount: fee,
      raw_last_event: st.raw,
    });
  }

  const paso = async (from: OrderStatus, to: OrderStatus, extra: { paid_at?: Date } = {}): Promise<void> => {
    const r = transicionar({ from, to, actor: ACTOR, payload: ref as Record<string, JsonValue> });
    if (!r.ok) throw new Error(`Transición inválida ${from} → ${to}: ${r.error.code}`);
    const aplicada = await fuente.aplicarTransicion(pedido.id, r.event, extra);
    if (!aplicada) throw new ErrorReintentable('conflicto_estado');
  };

  switch (st.status) {
    case 'pending':
    case 'created':
      return terminar('sin_cambio', pedido.id, true);
    case 'declined':
    case 'voided':
    case 'error':
    case 'expired': {
      if (pago.purpose === 'cod_deposit') return terminar('sin_cambio', pedido.id, true);
      const pagos = await fuente.pagosDelPedido(pedido.id);
      const ultimo = pagos.filter((p) => p.purpose === 'full').at(-1);
      if (pedido.status === 'pendiente_pago' && ultimo?.id === pago.id) {
        await paso('pendiente_pago', 'pago_rechazado');
        return terminar('pago_rechazado', pedido.id, true);
      }
      return terminar('sin_cambio', pedido.id, true);
    }
    case 'approved':
      if (pago.purpose === 'cod_deposit') return aprobarAbono(deps, pedido, pago, ref, paso, terminar, ahora());
      return aprobarPagoCompleto(deps, pedido, pago, ref, paso, terminar, ahora(), { reactivarExpirado: true });
  }
}

async function aprobarAbono(
  deps: DepsJobWompi,
  pedido: PedidoFila,
  pago: PagoFila,
  ref: Record<string, string>,
  paso: Paso,
  terminar: Terminar,
  ahora: Date,
): Promise<ResultadoJob> {
  const { fuente } = deps;
  // D-064: el asesor ya fijó el recaudo; un link viejo pagado después sería cobrar dos veces. Se devuelve a mano.
  if (pedido.confirmado_a_mano && pedido.status !== 'cancelado') {
    await fuente.registrarAlerta(pedido.id, 'abono_sobre_confirmado', ref);
    return terminar('pago_duplicado', pedido.id, false);
  }
  if (await duplicado(deps, pedido, pago, ref)) return terminar('pago_duplicado', pedido.id, false);

  const continuar = async (accion: AccionPago): Promise<ResultadoJob> => {
    await deps.cancelarJobsCod(pedido.id);
    await despuesDePagar(deps, pedido, ref);
    return terminar(accion, pedido.id, true);
  };

  switch (pedido.status) {
    case 'esperando_abono':
    case 'abandonado': {
      // confirmar_stock vuelve a reservar si el abandono ya liberó el stock (abono tardío).
      const stock = await fuente.confirmarStock(pedido.id);
      if (!stock.ok) {
        if (pedido.status === 'abandonado') {
          await paso('abandonado', 'requiere_reembolso');
          await fuente.registrarAlerta(pedido.id, 'abono_tardio_sin_stock', ref);
          await deps.cancelarJobsCod(pedido.id);
          return terminar('requiere_reembolso', pedido.id, true);
        }
        await fuente.registrarAlerta(pedido.id, 'sin_stock_al_aprobar', ref);
        return terminar('sin_stock', pedido.id, false);
      }
      const desde = pedido.status;
      await paso(desde, 'abono_pagado', { paid_at: ahora });
      if (desde === 'abandonado') await fuente.registrarAlerta(pedido.id, 'abono_tardio_reactivado', ref);
      return continuar('abono_pagado');
    }
    case 'abono_pagado': {
      const stock = await fuente.confirmarStock(pedido.id);
      if (!stock.ok) {
        await fuente.registrarAlerta(pedido.id, 'sin_stock_al_aprobar', ref);
        return terminar('sin_stock', pedido.id, false);
      }
      return continuar('ya_pagado');
    }
    case 'requiere_reembolso':
      return terminar('sin_cambio', pedido.id, true);
    case 'cancelado':
      // Sin recordatorios que cancelar: `cancelar_pedido` no deja el pedido en un estado de cobro.
      return pagoSobreCancelado(deps, pedido, pago, ref, terminar);
    default:
      if (DESPUES_DEL_PAGO.has(pedido.status)) return terminar('ya_pagado', pedido.id, true);
      await fuente.registrarAlerta(pedido.id, 'pago_en_estado_inesperado', { ...ref, estado: pedido.status });
      return terminar('estado_inesperado', pedido.id, false);
  }
}
