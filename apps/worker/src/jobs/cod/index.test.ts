import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearProcesadorCod, dependenciasCodDesdeEnv } from './index.js';

const ENV = {
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SECRET_KEY: 'llave-de-servidor-ficticia',
  APP_ENCRYPTION_KEY: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=',
};

describe('dependenciasCodDesdeEnv', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('arma las dependencias de la cola', () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    const d = dependenciasCodDesdeEnv();
    expect(typeof d.fuente.pedido).toBe('function');
    expect(typeof d.whatsapp).toBe('function');
  });

  it.each(Object.keys(ENV))('sin %s lanza sin mostrar valores', (falta) => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, k === falta ? '' : v);
    expect(() => dependenciasCodDesdeEnv()).toThrow(/Faltan/);
  });
});

describe('procesador cod.reenviar', () => {
  it('rechaza datos sin solicitado_en ISO UTC válido', async () => {
    const p = crearProcesadorCod({} as never);
    const order_id = '00000000-0000-4000-8000-0000000000aa';
    for (const solicitado_en of [undefined, 'ayer', '2026-10-20 18:00', 12]) {
      expect(await p({ name: 'cod.reenviar', data: { order_id, solicitado_en } } as never)).toEqual({ ok: false, motivo: 'datos_invalidos' });
    }
  });
});

describe('jobs programados antes de D-064', () => {
  it('recordatorio, abandono y aviso de cancelación terminan sin tocar nada', async () => {
    const p = crearProcesadorCod({} as never);
    const order_id = '00000000-0000-4000-8000-0000000000aa';
    for (const name of ['cod.recordatorio', 'cod.abandono', 'cod.aviso_cancelacion']) {
      expect(await p({ name, data: { order_id, n: 1 } } as never)).toEqual({ ok: true, ignorado: name });
    }
  });
});
