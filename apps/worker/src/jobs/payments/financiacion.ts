/**
 * Qué hace el pedido cuando la entidad de crédito (Addi, Sistecrédito) informa un estado ya validado (referencia,
 * monto y moneda comparados por el job del proveedor). Nunca degrada un aprobado ni reabre un rechazo con un
 * pendiente tardío. Aprobado → `aprobarPagoCompleto`; rechazo del último intento → `pago_rechazado`. Idempotente.
 */
import { transicionar, type JsonValue, type OrderStatus } from '@izao/core/order-state';
import { comisionPasarela } from '@izao/core/pricing';
import type { PaymentStatus } from '@izao/core/contracts';
import { ErrorReintentable, aprobarPagoCompleto, type DepsAprobacion, type ResultadoJob, type Terminar } from './aprobacion.js';
import type { FuenteFinanciacionWorker, PagoFila, PedidoFila } from './fuente.js';

export interface EstadoFinanciacion {
  proveedor: 'addi' | 'sistecredito';
  job: string;
  status: PaymentStatus;
  transactionId: string;
  raw: unknown;
  ref: Record<string, string>;
}

const FINALES_NO_APROBADOS = new Set(['declined', 'voided', 'error', 'expired']);

export async function aplicarEstadoFinanciacion(
  deps: DepsAprobacion & { fuente: FuenteFinanciacionWorker },
  pedido: PedidoFila,
  pago: PagoFila,
  e: EstadoFinanciacion,
  terminar: Terminar,
  ahora: Date,
): Promise<ResultadoJob> {
  const { fuente } = deps;
  const { status, transactionId, ref } = e;
  if (pago.status === 'approved' && status !== 'approved') {
    // Un aprobado no se degrada: lo revisa el admin.
    await fuente.registrarAlerta(pedido.id, `aprobado_luego_${status}`, ref);
    return terminar('sin_cambio', pedido.id, true);
  }
  if (FINALES_NO_APROBADOS.has(pago.status) && status === 'pending') {
    // Pendiente que llega después de un estado final (reintentos fuera de orden).
    return terminar('sin_cambio', pedido.id, true);
  }
  if (pago.status !== status || pago.provider_transaction_id !== transactionId) {
    let fee: bigint | null = null;
    if (status === 'approved') {
      const cfg = await fuente.comision(pedido.country_code, e.proveedor);
      fee = cfg ? comisionPasarela(pago.amount, cfg) : null;
    }
    await fuente.actualizarPago(pago.id, { status, provider_transaction_id: transactionId, fee_amount: fee, raw_last_event: e.raw });
  }

  const paso = async (from: OrderStatus, to: OrderStatus, extra: { paid_at?: Date } = {}): Promise<void> => {
    const r = transicionar({ from, to, actor: `webhook:${e.proveedor}`, payload: ref as Record<string, JsonValue> });
    if (!r.ok) throw new Error(`Transición inválida ${from} → ${to}: ${r.error.code}`);
    const aplicada = await fuente.aplicarTransicion(pedido.id, r.event, extra);
    if (!aplicada) throw new ErrorReintentable('conflicto_estado', e.job);
  };

  switch (status) {
    case 'pending':
    case 'created':
      return terminar('sin_cambio', pedido.id, true);
    case 'declined':
    case 'voided':
    case 'error':
    case 'expired': {
      const pagos = await fuente.pagosDelPedido(pedido.id);
      const ultimo = pagos.filter((p) => p.purpose === 'financing').at(-1);
      if (pedido.status === 'pendiente_pago' && ultimo?.id === pago.id) {
        await paso('pendiente_pago', 'pago_rechazado');
        return terminar('pago_rechazado', pedido.id, true);
      }
      return terminar('sin_cambio', pedido.id, true);
    }
    case 'approved':
      return aprobarPagoCompleto(deps, pedido, pago, ref, paso, terminar, ahora);
  }
}
