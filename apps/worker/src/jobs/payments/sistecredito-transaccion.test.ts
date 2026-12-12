import { describe, expect, it } from 'vitest';
import type { OrderStatusEvent } from '@izao/core/order-state';
import { crearClienteSistecredito, parseSistecreditoCredentials } from '@izao/sistecredito';
import { VALORES_SISTECREDITO_PRUEBA, fetchFalso, respuestaSistecredito } from '@izao/sistecredito/mock';
import type { PagoFila, PedidoFila, ResultadoWebhook } from './fuente.js';
import { ErrorReintentable } from './aprobacion.js';
import { procesarTransaccionSistecredito, type FuenteSistecreditoWorker } from './sistecredito-transaccion.js';

const ORDER = '00000000-0000-4000-8000-000000000001';
const TX = '649c9772e676c45adaab7f7d';

function escenario(o: { estado?: string; valor?: number; pedido?: Partial<PedidoFila>; status?: number } = {}) {
  const pedido: PedidoFila = {
    id: ORDER,
    number: 'IZ-CO-000123',
    status: 'pendiente_pago',
    country_code: 'CO',
    currency_code: 'COP',
    payment_method: 'sistecredito',
    stock_state: 'reserved',
    ...o.pedido,
  };
  const pago: PagoFila = {
    id: 'pago-1',
    order_id: ORDER,
    provider: 'sistecredito',
    purpose: 'financing',
    amount: 110_000n,
    currency_code: 'COP',
    status: 'created',
    provider_reference: 'IZCO000123S1',
    provider_transaction_id: TX,
    payment_link_id: null,
    created_at: '2026-12-11T15:00:00.000Z',
  };
  const eventos: OrderStatusEvent[] = [];
  const alertas: string[] = [];
  const webhooks: ResultadoWebhook[] = [];
  const transportadora: string[] = [];
  const creds = parseSistecreditoCredentials(VALORES_SISTECREDITO_PRUEBA, 'sandbox');
  if (!creds.ok) throw new Error('fixture inválido');
  const fuente: FuenteSistecreditoWorker = {
    credencialesSistecredito: async () => creds.credenciales,
    pagosPorReferencia: async (ref) => (ref === pago.provider_reference ? [pago] : []),
    pagosDelPedido: async () => [pago],
    pedido: async () => ({ ...pedido }),
    actualizarPago: async (_id, c) => {
      pago.status = c.status;
    },
    comision: async () => null,
    confirmarStock: async () => ({ ok: true, estado: 'confirmed' }),
    confirmarCanje: async () => ({ ok: true, estado: 'sin_codigo' }),
    aplicarTransicion: async (_id, e) => {
      eventos.push(e);
      pedido.status = e.to_status;
      return true;
    },
    registrarAlerta: async (_id, motivo) => void alertas.push(motivo),
    marcarWebhook: async (_id, r) => void webhooks.push(r),
  };
  const f = fetchFalso({
    status: o.status,
    body: respuestaSistecredito({ id: TX, invoice: 'IZCO000123S1', estado: o.estado ?? 'Approved', valor: o.valor ?? 110_000 }),
  });
  const correr = () =>
    procesarTransaccionSistecredito(
      { event_id: `${TX}.Approved`, transaction_id: TX },
      {
        fuente,
        cliente: (c) => crearClienteSistecredito({ credenciales: c, fetchImpl: f.fetch }),
        encolarTransportadora: async (id) => void transportadora.push(id),
      },
    );
  return { correr, pago, pedido, eventos, alertas, webhooks, transportadora };
}

describe('sistecredito.transaccion', () => {
  it('aprobado y monto exacto → pagado y transportadora; repetirlo no duplica la transición', async () => {
    const e = escenario();
    expect((await e.correr()).accion).toBe('pagado');
    expect((await e.correr()).accion).toBe('ya_pagado');
    expect(e.eventos.map((x) => x.to_status)).toEqual(['pagado']);
    expect(e.transportadora.length).toBeGreaterThan(0);
  });

  it('monto distinto → alerta y no aprueba', async () => {
    const e = escenario({ valor: 100_000 });
    expect((await e.correr()).accion).toBe('monto_no_coincide');
    expect(e.eventos).toEqual([]);
    expect(e.alertas).toContain('monto_no_coincide');
  });

  it('rechazado → pago_rechazado', async () => {
    const e = escenario({ estado: 'Rejected' });
    expect((await e.correr()).accion).toBe('pago_rechazado');
  });

  it('pasarela caída → reintentable y sin cambios', async () => {
    const e = escenario({ status: 500 });
    await expect(e.correr()).rejects.toBeInstanceOf(ErrorReintentable);
    expect(e.pago.status).toBe('created');
  });
});
