import { describe, expect, it, vi } from 'vitest';
import { evaluarCobro, leerAbono } from './cobro';
import { encolarCobro, type ColaCobro } from './cola-cobro';

describe('evaluarCobro', () => {
  it('aplica solo a contra entrega por confirmar', () => {
    expect(evaluarCobro({ payment_method: 'cod', status: 'esperando_abono' })).toEqual({ aplica: true, motivo: null });
    expect(evaluarCobro({ payment_method: 'wompi', status: 'pendiente_pago' }).aplica).toBe(false);
    expect(evaluarCobro({ payment_method: 'cod', status: 'abono_pagado' }).aplica).toBe(false);
  });
});

describe('leerAbono', () => {
  it('pesos con o sin separador de miles; dólares con punto o coma', () => {
    for (const t of ['20000', '20.000', '$ 20.000', '20,000']) expect(leerAbono(t, 'COP')).toBe(20_000n);
    expect(leerAbono('0', 'COP')).toBe(0n);
    expect(leerAbono('5,5', 'USD')).toBe(550n);
    expect(leerAbono('5.50', 'USD')).toBe(550n);
  });

  it('no adivina montos ambiguos, negativos o vacíos', () => {
    for (const t of ['', '-1', '20.00', 'abc', '1e5', '20.0000']) expect(leerAbono(t, 'COP')).toBeNull();
    expect(leerAbono('5.555', 'USD')).toBeNull();
  });
});

describe('encolarCobro', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const T1 = new Date('2026-10-20T15:00:00.000Z');

  it('agrega cod.reenviar con el instante de la solicitud y un jobId propio', async () => {
    const add = vi.fn(async () => undefined);
    const q: ColaCobro = { add };
    expect(await encolarCobro(ID, q, () => T1)).toBe('encolado');
    expect(add).toHaveBeenCalledWith(
      'cod.reenviar',
      { order_id: ID, solicitado_en: '2026-10-20T15:00:00.000Z' },
      expect.objectContaining({ jobId: `cod.reenviar.${ID}.${T1.getTime()}`, attempts: 8 }),
    );
  });

  it('dos solicitudes en instantes distintos son jobs distintos', async () => {
    const ids: string[] = [];
    const q: ColaCobro = { add: async (_n, _d, o) => void ids.push(String(o.jobId)) };
    await encolarCobro(ID, q, () => T1);
    await encolarCobro(ID, q, () => new Date(T1.getTime() + 61_000));
    expect(new Set(ids).size).toBe(2);
  });

  it('rechaza ids que no son UUID', async () => {
    await expect(encolarCobro('no-uuid', { add: vi.fn() }, () => T1)).rejects.toThrow(RangeError);
  });
});
