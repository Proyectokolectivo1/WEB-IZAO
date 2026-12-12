'use server';

import { revalidatePath } from 'next/cache';
import { adminDeAccion } from '@/lib/admin/crud/servidor';
import { crearVentaManual, type EntradaVenta, type ResultadoVenta } from '@/lib/admin/pedidos/venta-manual';
import { ipDelCliente } from '@/lib/auth/cabeceras';
import { ciudadesDe } from '@/lib/store/checkout-datos';

/** Venta manual: registrar contra entrega lo hace un operador; darla por pagada, solo el administrador. */
export async function crearVenta(entrada: EntradaVenta): Promise<ResultadoVenta> {
  const permiso = await adminDeAccion('pedidos', entrada.cobro === 'pagado' ? 'pedidos.marcar_pagado' : 'pedidos.confirmar_abono');
  if ('error' in permiso) return { ok: false, mensaje: permiso.error.mensaje ?? 'No tienes permiso para esta acción.' };
  const r = await crearVentaManual({ entrada, actor: permiso.admin.userId, ip: await ipDelCliente() });
  if (r.ok) revalidatePath('/admin/pedidos');
  return r;
}

export async function ciudadesVenta(pais: 'co' | 'ec', regionId: string) {
  const permiso = await adminDeAccion('pedidos', 'pedidos.ver');
  if ('error' in permiso) return [];
  return (await ciudadesDe(pais, regionId)) ?? [];
}
