import { describe, expect, it } from 'vitest';
import { autenticacionSistecredito, type DatosJobSistecredito } from '@izao/sistecredito';
import { manejarWebhookSistecredito } from './manejar';

const TOKEN = 'token-ficticio';

function escenario() {
  const registrados = new Set<string>();
  const encolados: DatosJobSistecredito[] = [];
  let procesado = false;
  const enviar = (auth = autenticacionSistecredito(TOKEN, 'IZCO1S1')) =>
    manejarWebhookSistecredito(
      new Request('https://izao.test/api/webhooks/sistecredito', {
        method: 'POST',
        body: JSON.stringify({ _id: 'abc', invoice: 'IZCO1S1', transactionStatus: 'Approved', extraData: { Authentication: auth } }),
      }),
      {
        credenciales: async () => ({ applicationToken: TOKEN }),
        registrar: async (e) => {
          registrados.add(e.event_id);
          return { procesado };
        },
        encolar: async (d) => void encolados.push(d),
      },
    );
  return { enviar, registrados, encolados, marcarProcesado: () => (procesado = true) };
}

describe('webhook de Sistecrédito', () => {
  it('registra y encola; un evento ya procesado responde 200 sin encolar', async () => {
    const e = escenario();
    expect((await e.enviar()).status).toBe(200);
    e.marcarProcesado();
    expect((await e.enviar()).status).toBe(200);
    expect(e.encolados).toEqual([{ event_id: 'abc.Approved', transaction_id: 'abc' }]);
  });

  it('HMAC inválido → 401 sin registrar', async () => {
    const e = escenario();
    expect((await e.enviar('otro')).status).toBe(401);
    expect(e.registrados.size).toBe(0);
  });
});
