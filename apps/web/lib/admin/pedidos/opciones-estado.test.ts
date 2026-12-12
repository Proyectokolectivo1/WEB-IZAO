import { describe, expect, it } from 'vitest';
import { opcionesEstado } from './opciones-estado';

const todo = { corregir: true, confirmar: true, marcarPagado: true, cancelar: true };
const valores = (status: string, payment_method: string, confirmado: boolean, p = todo) =>
  opcionesEstado({ status, payment_method, confirmado }, p).map((o) => o.valor);

describe('opcionesEstado', () => {
  it('contra entrega por confirmar ofrece despachar o cancelar', () => {
    expect(valores('esperando_abono', 'cod', false)).toEqual(['confirmar_abono', 'confirmar_sin_abono', 'cancelar']);
  });
  it('un expirado se puede dar por pagado, recuperar como contra entrega o cancelar (D-068)', () => {
    expect(valores('expirado', 'wompi', false)).toEqual(['marcar_pagado', 'recuperar_contra_entrega', 'cancelar']);
  });
  it('sin permiso de administrador no ofrece correcciones ni cancelar', () => {
    expect(valores('en_transito', 'cod', true, { corregir: false, confirmar: true, marcarPagado: false, cancelar: false })).toEqual([]);
  });
});
