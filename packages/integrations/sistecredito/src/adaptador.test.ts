import { describe, expect, it } from 'vitest';
import { parseSistecreditoCredentials } from './credentials';
import { ErrorSistecredito, crearClienteSistecredito, probarCredencialesSistecredito } from './adaptador';
import { construirTransaccionSistecredito, referenciaSistecredito } from './pedido';
import { autenticacionSistecredito, verificarWebhookSistecredito } from './webhook';
import { VALORES_SISTECREDITO_PRUEBA, fetchFalso, respuestaSistecredito } from './mock';

function credenciales() {
  const r = parseSistecreditoCredentials(VALORES_SISTECREDITO_PRUEBA, 'sandbox');
  if (!r.ok) throw new Error('fixture inválido');
  return r.credenciales;
}
const cliente = (f: typeof fetch) => crearClienteSistecredito({ credenciales: credenciales(), fetchImpl: f });

const pedido = {
  number: 'IZ-CO-000123',
  country_code: 'CO' as const,
  currency_code: 'COP' as const,
  subtotal: 100_000n,
  discount_amount: 0n,
  financing_surcharge_amount: 10_000n,
  total_customer: 110_000n,
  items: [{ sku: 'A', quantity: 1, unit_price: 100_000n, line_discount: 0n }],
  document_type: 'CC',
  document_number: '1037000000',
};
const urls = { referencia: 'IZCO000123S1', urlRetorno: 'https://x.test/co/pedido/t', urlConfirmacion: 'https://x.test/api/webhooks/sistecredito', autenticacion: 'a' };

describe('transacción de Sistecrédito', () => {
  it('cobra el total con recargo, con referencia sin símbolos y distinta por intento', () => {
    expect(referenciaSistecredito('IZ-CO-000123', 2)).toBe('IZCO000123S2');
    const r = construirTransaccionSistecredito(pedido, urls);
    expect(r).toMatchObject({ ok: true, cuerpo: { value: 110000, currency: 'COP', paymentMethod: { paymentMethodId: 2 }, client: { docType: 'CC', document: '1037000000' } } });
  });
  it('se niega con descuento o documento no admitido', () => {
    expect(construirTransaccionSistecredito({ ...pedido, discount_amount: 1n }, urls)).toEqual({ ok: false, motivo: 'descuento' });
    expect(construirTransaccionSistecredito({ ...pedido, document_type: 'PAS' }, urls)).toEqual({ ok: false, motivo: 'documento' });
  });
});

describe('cliente de Sistecrédito', () => {
  it('envía las cabeceras del ambiente y lee la URL de pago', async () => {
    const f = fetchFalso({ body: respuestaSistecredito({ invoice: 'IZCO000123S1' }) });
    const t = await cliente(f.fetch).consultarTransaccion('abc');
    expect(t).toMatchObject({ estado: 'Pending', valor: 110000n, urlPago: 'https://pago.sistecredito.test/abc' });
    expect(f.llamadas[0]?.url).toBe('https://api.credinet.co/pay/GetTransactionResponse?transactionId=abc');
    expect(f.llamadas[0]?.init?.headers).toMatchObject({ SCOrigen: 'Staging', country: 'co', SCLocation: '0,0', ApplicationKey: VALORES_SISTECREDITO_PRUEBA.application_key });
  });
  it.each([
    [400, '738-TransactionsInvoiceIsAlreadyInStatus : Pending', 'FACTURA_EN_USO'],
    [400, '626-DocTypeInvalidValue', 'DOCUMENTO'],
    [401, 'Access denied', 'CREDENCIALES'],
    [500, 'x', 'HTTP'],
  ])('clasifica el error %s %s', async (status, message, codigo) => {
    const f = fetchFalso({ status, body: { errorCode: 400, message, data: null } });
    await expect(cliente(f.fetch).consultarTransaccion('abc')).rejects.toSatisfy((e) => e instanceof ErrorSistecredito && e.codigo === codigo);
  });
  it('"Probar conexión": no encontrada = llaves válidas; 401 = rechazadas', async () => {
    const ok = fetchFalso({ status: 400, body: { errorCode: 400, message: '708-TransactionNotFound' } });
    expect((await probarCredencialesSistecredito(credenciales(), { fetchImpl: ok.fetch })).ok).toBe(true);
    const mal = fetchFalso({ status: 401, body: {} });
    expect((await probarCredencialesSistecredito(credenciales(), { fetchImpl: mal.fetch })).ok).toBe(false);
  });
});

describe('webhook de Sistecrédito', () => {
  const token = VALORES_SISTECREDITO_PRUEBA.application_token;
  const cuerpo = (auth: string) =>
    new TextEncoder().encode(JSON.stringify({ _id: 'abc', invoice: 'IZCO000123S1', transactionStatus: 'Approved', client: { document: '1' }, extraData: { Authentication: auth } }));
  it('acepta el HMAC propio y no conserva datos del cliente', () => {
    const r = verificarWebhookSistecredito(cuerpo(autenticacionSistecredito(token, 'IZCO000123S1')), { applicationToken: token });
    expect(r).toMatchObject({ ok: true, transactionId: 'abc', evento: { event_id: 'abc.Approved' } });
    expect(JSON.stringify(r)).not.toContain('document');
  });
  it('rechaza sin HMAC o con el de otra factura', () => {
    for (const auth of ['', autenticacionSistecredito(token, 'OTRA')]) {
      expect(verificarWebhookSistecredito(cuerpo(auth), { applicationToken: token })).toEqual({ ok: false, motivo: 'autenticacion' });
    }
  });
});
