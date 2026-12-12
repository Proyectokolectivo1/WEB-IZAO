/**
 * Conciliación de Sistecrédito (§12.4, D-066): respaldo del webhook. En cada barrido (`pedidos.barrido`) y antes de
 * vencer un pedido se consulta la pasarela por las transacciones abiertas y se aplican por el mismo camino del job.
 */
import { ESTADOS_COBRO, VENTANA_CONCILIACION_MS, type ConciliadorWompi } from './conciliacion.js';
import type { PagoFila } from './fuente.js';
import {
  procesarTransaccionSistecredito,
  type DepsJobSistecredito,
  type FuenteSistecreditoWorker,
} from './sistecredito-transaccion.js';

export interface FuenteConciliacionSistecredito {
  /** Pagos de Sistecrédito con transacción creada, no cerrados, de pedidos aún cobrables; recientes primero. */
  solicitudesPorConciliar(desde: Date, estados: readonly string[], limite: number): Promise<PagoFila[]>;
}

export interface DepsConciliacionSistecredito extends DepsJobSistecredito {
  fuente: FuenteSistecreditoWorker & FuenteConciliacionSistecredito;
}

const LIMITE = 50;
const ABIERTOS = new Set(['created', 'pending', 'approved']);

export type ConciliadorSistecredito = Pick<ConciliadorWompi, 'conciliarPedido'> & {
  barrer(): Promise<{ revisados: number; errores: number }>;
};

export function crearConciliadorSistecredito(deps: DepsConciliacionSistecredito): ConciliadorSistecredito {
  const ahora = deps.ahora ?? (() => new Date());

  async function conciliar(p: PagoFila): Promise<boolean> {
    const id = p.provider_transaction_id as string;
    try {
      await procesarTransaccionSistecredito({ event_id: `conciliacion.${id}`, transaction_id: id }, deps);
      return true;
    } catch (e) {
      console.error(`[worker] conciliación Sistecrédito: pago ${p.id} sin conciliar: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}`);
      return false;
    }
  }
  const abierto = (p: PagoFila) => p.provider_transaction_id !== null && ABIERTOS.has(p.status);

  return {
    async barrer() {
      const desde = new Date(ahora().getTime() - VENTANA_CONCILIACION_MS);
      const candidatos = (await deps.fuente.solicitudesPorConciliar(desde, ESTADOS_COBRO, LIMITE)).filter(abierto);
      let errores = 0;
      for (const p of candidatos) if (!(await conciliar(p))) errores += 1;
      return { revisados: candidatos.length, errores };
    },
    async conciliarPedido(orderId) {
      const pagos = (await deps.fuente.pagosDelPedido(orderId)).filter(abierto);
      if (pagos.length === 0) return 'sin_pagos';
      let ok = true;
      for (const p of pagos) if (!(await conciliar(p))) ok = false;
      return ok ? 'conciliado' : 'fallo';
    },
  };
}

/** Junta la conciliación de Wompi y la de Sistecrédito en la interfaz que usa el barrido. */
export function combinarConciliadores(wompi: ConciliadorWompi, sistecredito: ConciliadorSistecredito): ConciliadorWompi {
  return {
    async barrer() {
      const r = await wompi.barrer();
      try {
        await sistecredito.barrer();
      } catch (e) {
        console.error(`[worker] conciliación Sistecrédito falló: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}`);
      }
      return r;
    },
    async conciliarPedido(orderId) {
      const a = await wompi.conciliarPedido(orderId);
      const b = await sistecredito.conciliarPedido(orderId);
      if (a === 'fallo' || b === 'fallo') return 'fallo';
      return a === 'sin_pagos' && b === 'sin_pagos' ? 'sin_pagos' : 'conciliado';
    },
  };
}
