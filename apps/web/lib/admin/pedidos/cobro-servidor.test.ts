import { beforeEach, describe, expect, it, vi } from 'vitest';

const { auditar } = vi.hoisted(() => ({ auditar: vi.fn(async (_e: unknown) => true) }));
vi.mock('@/lib/admin/auditoria', () => ({ auditarCambio: auditar }));

import { clienteFalso } from '../crud/cliente-falso';
import { cambiarGestionBd, reenviarCobroBd } from './cobro-servidor';

const ID = '11111111-1111-4111-8111-111111111111';
const AHORA = new Date('2026-10-20T15:00:00Z');
const comun = { actor: 'u1', ip: null, ahora: () => AHORA };
const pedido = (extra: Record<string, unknown> = {}) => ({
  number: 'IZ-1001',
  country_code: 'CO',
  payment_method: 'cod',
  status: 'esperando_abono',
  ...extra,
});
beforeEach(() => auditar.mockClear());

describe('reenviarCobroBd', () => {
  it('encola, registra el evento con actor admin y audita', async () => {
    const { cliente, llamadas } = clienteFalso({
      'orders.select': { data: pedido() },
      'order_events.select': { data: [] },
      'order_events.insert': { data: null },
    });
    const encolar = vi.fn(async (_id: string) => 'encolado' as const);
    const r = await reenviarCobroBd({ cliente, orderId: ID, encolar, ...comun });
    expect(r).toMatchObject({ ok: true, resultado: 'encolado' });
    expect(encolar).toHaveBeenCalledWith(ID);
    const ev = llamadas.find((l) => l.clave === 'order_events.insert')?.args[0] as Record<string, unknown>;
    expect(ev).toMatchObject({ order_id: ID, type: 'cobro_reenvio_solicitado', actor: 'admin:u1' });
    expect(auditar.mock.calls[0]![0]).toMatchObject({ accion: 'pedido.cobro_reenviado' });
  });

  it('un segundo clic dentro del minuto no encola', async () => {
    const { cliente } = clienteFalso({
      'orders.select': { data: pedido() },
      'order_events.select': { data: [{ id: 'e1' }] },
    });
    const encolar = vi.fn(async () => 'encolado' as const);
    const r = await reenviarCobroBd({ cliente, orderId: ID, encolar, ...comun });
    expect(r.ok).toBe(false);
    expect(encolar).not.toHaveBeenCalled();
  });

  it('con el pedido en otro estado o de otro método no encola', async () => {
    for (const p of [pedido({ status: 'abono_pagado' }), pedido({ payment_method: 'wompi' })]) {
      const { cliente } = clienteFalso({ 'orders.select': { data: p } });
      const encolar = vi.fn(async () => 'encolado' as const);
      expect((await reenviarCobroBd({ cliente, orderId: ID, encolar, ...comun })).ok).toBe(false);
      expect(encolar).not.toHaveBeenCalled();
    }
  });

  it('si la cola falla no registra evento ni auditoría y no filtra el error', async () => {
    const { cliente, llamadas } = clienteFalso({
      'orders.select': { data: pedido() },
      'order_events.select': { data: [] },
    });
    const espia = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await reenviarCobroBd({
      cliente,
      orderId: ID,
      encolar: async () => {
        throw new Error('redis://usuario:clave@host');
      },
      ...comun,
    });
    espia.mockRestore();
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('redis://');
    expect(llamadas.some((l) => l.clave === 'order_events.insert')).toBe(false);
    expect(auditar).not.toHaveBeenCalled();
  });
});

describe('cambiarGestionBd', () => {
  it('guarda la gestión y audita', async () => {
    const { cliente } = clienteFalso({ 'orders.update': { data: [{ number: 'IZ-1001' }] } });
    expect((await cambiarGestionBd({ cliente, orderId: ID, gestion: 'en_gestion', ...comun })).ok).toBe(true);
    expect(auditar.mock.calls[0]![0]).toMatchObject({ accion: 'pedido.gestion_whatsapp', actor: 'u1' });
  });

  it('rechaza un valor desconocido o un pedido que ya no está por confirmar', async () => {
    const { cliente } = clienteFalso({ 'orders.update': { data: [] } });
    expect((await cambiarGestionBd({ cliente, orderId: ID, gestion: 'otra', ...comun })).ok).toBe(false);
    expect((await cambiarGestionBd({ cliente, orderId: ID, gestion: 'en_gestion', ...comun })).ok).toBe(false);
    expect(auditar).not.toHaveBeenCalled();
  });
});
