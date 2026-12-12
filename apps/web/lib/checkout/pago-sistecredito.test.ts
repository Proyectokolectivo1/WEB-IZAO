import { describe, expect, it } from 'vitest';
import type { OrderStatusEvent } from '@izao/core/order-state';
import { crearClienteSistecredito, parseSistecreditoCredentials } from '@izao/sistecredito';
import { VALORES_SISTECREDITO_PRUEBA, fetchFalso, respuestaSistecredito } from '@izao/sistecredito/mock';
import {
  prepararPagoSistecredito,
  type FuentePagosSistecredito,
  type IntentoSistecredito,
  type PedidoSistecreditoParaPago,
} from './pago-sistecredito';

const AHORA = new Date('2026-12-11T15:00:00.000Z');

function escenario(o: { pedido?: Partial<PedidoSistecreditoParaPago>; intentos?: IntentoSistecredito[] } = {}) {
  const pedido: PedidoSistecreditoParaPago = {
    id: 'o1',
    number: 'IZ-CO-000123',
    public_token: 'tok_publico_123',
    status: 'pendiente_pago',
    payment_method: 'sistecredito',
    country_code: 'CO',
    currency_code: 'COP',
    subtotal: 100_000n,
    discount_amount: 0n,
    financing_surcharge_amount: 10_000n,
    total_customer: 110_000n,
    contact_first_name: 'Ana',
    contact_last_name: 'Prueba',
    contact_email: null,
    contact_phone_e164: '+573000000000',
    document_type: 'CC',
    document_number: '1037000000',
    shipping_address1: 'Calle 1',
    shipping_address2: null,
    shipping_city_name: 'Medellín',
    stock_reserved_until: new Date('2026-12-11T16:00:00.000Z'),
    items: [{ sku: 'A', name: 'Aroma', variant_label: null, quantity: 1, unit_price: 100_000n, line_discount: 0n }],
    ...o.pedido,
  };
  const intentos = [...(o.intentos ?? [])];
  const eventos: OrderStatusEvent[] = [];
  const guardados: { status: string; checkout_url: string | null; transaction_id: string | null }[] = [];
  const creds = parseSistecreditoCredentials(VALORES_SISTECREDITO_PRUEBA, 'sandbox');
  if (!creds.ok) throw new Error('fixture inválido');
  const fuente: FuentePagosSistecredito = {
    pedidoPorId: async () => pedido,
    intentos: async () => intentos,
    credenciales: async () => creds.credenciales,
    insertarIntento: async (n) => ({
      ok: true,
      intento: { id: 'p1', status: 'created', provider_reference: n.provider_reference, checkout_url: null, created_at: AHORA },
    }),
    completarIntento: async (_id, c) => void guardados.push(c),
    aplicarTransicion: async (_id, e) => {
      eventos.push(e);
      return true;
    },
  };
  const correr = (...respuestas: { status?: number; body: unknown }[]) => {
    const f = fetchFalso(...respuestas);
    const r = prepararPagoSistecredito(fuente, pedido, {
      ahora: AHORA,
      urlSitio: 'https://izao.test',
      esperar: async () => {},
      cliente: (c) => crearClienteSistecredito({ credenciales: c, fetchImpl: f.fetch }),
    });
    return { r, f };
  };
  return { correr, eventos, guardados };
}

const pendiente = respuestaSistecredito({ invoice: 'IZCO000123S1', estado: 'PendingForPaymentMethod', urlPago: null });

describe('prepararPagoSistecredito', () => {
  it('crea, consulta hasta tener URL y guarda el id de la transacción', async () => {
    const e = escenario();
    const { r, f } = e.correr({ body: pendiente }, { body: respuestaSistecredito({ invoice: 'IZCO000123S1' }) });
    expect(await r).toMatchObject({ ok: true, pago: { checkout_url: 'https://pago.sistecredito.test/abc', reference: 'IZCO000123S1' } });
    const enviado = JSON.parse(String(f.llamadas[0]?.init?.body));
    expect(enviado).toMatchObject({
      value: 110000,
      urlResponse: 'https://izao.test/co/pedido/tok_publico_123',
      urlConfirmation: 'https://izao.test/api/webhooks/sistecredito',
    });
    expect(e.guardados[0]?.transaction_id).toBe('649c9772e676c45adaab7f7d');
  });

  it('rechazo de la entidad → pago_rechazado; 802 = monto mínimo', async () => {
    const e = escenario();
    const { r } = e.correr({ body: respuestaSistecredito({ invoice: 'x', estado: 'Rejected', urlPago: null, codeResponse: '802' }) });
    expect(await r).toEqual({ ok: false, motivo: 'monto_minimo' });
    expect(e.eventos.map((x) => x.to_status)).toEqual(['pago_rechazado']);
  });

  it('801 (solicitud en proceso) no rechaza el pedido', async () => {
    const e = escenario();
    const { r } = e.correr({ body: respuestaSistecredito({ invoice: 'x', estado: 'Rejected', urlPago: null, codeResponse: '801' }) });
    expect(await r).toEqual({ ok: false, motivo: 'solicitud_en_proceso' });
    expect(e.eventos).toEqual([]);
  });

  it('reintento tras pago_rechazado: vuelve a pendiente_pago con otra factura', async () => {
    const previo: IntentoSistecredito = { id: 'p0', status: 'declined', provider_reference: 'IZCO000123S1', checkout_url: null, created_at: AHORA };
    const e = escenario({ pedido: { status: 'pago_rechazado' }, intentos: [previo] });
    const { r } = e.correr({ body: respuestaSistecredito({ invoice: 'IZCO000123S2' }) });
    expect(await r).toMatchObject({ ok: true, pago: { reference: 'IZCO000123S2' } });
    expect(e.eventos.map((x) => x.to_status)).toEqual(['pendiente_pago']);
  });

  it('llaves rechazadas → sin_credenciales; pedido vencido no llama a la pasarela', async () => {
    const e = escenario();
    expect(await e.correr({ status: 401, body: {} }).r).toEqual({ ok: false, motivo: 'sin_credenciales' });
    const v = escenario({ pedido: { stock_reserved_until: AHORA } }).correr();
    expect(await v.r).toEqual({ ok: false, motivo: 'vencido' });
    expect(v.f.llamadas).toHaveLength(0);
  });
});
