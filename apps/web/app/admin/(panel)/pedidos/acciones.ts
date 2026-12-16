'use server';

import { revalidatePath } from 'next/cache';
import { adminDeAccion } from '@/lib/admin/crud/servidor';
import { encolarCobro } from '@/lib/admin/pedidos/cola-cobro';
import { cambiarGestionBd, reenviarCobroBd } from '@/lib/admin/pedidos/cobro-servidor';
import { reintentarEnvioMasterShop } from '@/app/api/webhooks/mastershop/cola';
import { agregarNotaBd, marcarEntregadoInternoBd, cancelarPedidoBd, confirmarAbonoBd, marcarPagadoBd, recuperarContraEntregaBd, reimprimirEtiquetaBd, reintentarEnvioBd, type ResultadoPedido } from '@/lib/admin/pedidos/acciones-servidor';
import { corregirEstadoBd } from '@/lib/admin/pedidos/estado-servidor';
import { editarDireccionBd, editarProductosBd, previsualizarProductosBd, type ResultadoEdicion, type ResultadoVistaPrevia } from '@/lib/admin/pedidos/edicion-servidor';
import { fuenteSupabase } from '@/lib/checkout/fuente-supabase';
import { encolarRecalculoMetricas } from '@/app/api/checkout/cola-metricas';
import { confirmarStockPedido, crearCancelarEnMasterShop } from '@/lib/admin/pedidos/externos-servidor';
import { ipDelCliente } from '@/lib/auth/cabeceras';
import type { AccionId } from '@/lib/auth/permissions';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type RespuestaCobro = { ok: true; mensaje?: string } | { ok: false; mensaje: string };

/** Reenviar el mensaje de contra entrega: operador y administrador. */
export async function reenviarCobro(orderId: string): Promise<RespuestaCobro> {
  const entrada = await adminDeAccion('pedidos', 'pedidos.reenviar_cobro');
  if ('error' in entrada) return { ok: false, mensaje: entrada.error.mensaje ?? 'No tienes permiso para esta acción.' };
  if (!UUID.test(orderId)) return { ok: false, mensaje: 'Identificador no válido.' };
  const r = await reenviarCobroBd({
    cliente: crearClienteServicio(),
    orderId,
    actor: entrada.admin.userId,
    ip: await ipDelCliente(),
    encolar: (id) => encolarCobro(id),
  });
  revalidatePath(`/admin/pedidos/${orderId}`);
  return r.ok ? { ok: true, ...(r.mensaje ? { mensaje: r.mensaje } : {}) } : r;
}

// ---------------------------------------------------------------------------
// Acciones operativas (§24.1, §24.3). Cada una verifica su permiso exacto antes de leer o escribir nada.
// ---------------------------------------------------------------------------

type Entrada = { cliente: ReturnType<typeof crearClienteServicio>; actor: string; ip: string | null };

async function conPermiso(
  accion: AccionId,
  orderId: string,
  ejecutar: (e: Entrada) => Promise<ResultadoPedido>,
): Promise<ResultadoPedido> {
  const entrada = await adminDeAccion('pedidos', accion);
  if ('error' in entrada) return { ok: false, mensaje: entrada.error.mensaje ?? 'No tienes permiso para esta acción.' };
  if (!UUID.test(orderId)) return { ok: false, mensaje: 'Identificador no válido.' };
  const r = await ejecutar({ cliente: crearClienteServicio(), actor: entrada.admin.userId, ip: await ipDelCliente() });
  revalidatePath(`/admin/pedidos/${orderId}`);
  revalidatePath('/admin/pedidos');
  return r;
}

/** Cancelar: solo administrador. Cancela también en MasterShop si el envío está en 1–2. */
export async function cancelarPedido(orderId: string, motivo: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.cancelar', orderId, (e) =>
    cancelarPedidoBd({
      ...e,
      orderId,
      motivo,
      cancelarEnMasterShop: crearCancelarEnMasterShop(e.cliente),
    }),
  );
}

/** Marcar pagado (solo `pendiente_manual`): solo administrador. */
export async function marcarPagado(orderId: string, referencia: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.marcar_pagado', orderId, (e) =>
    marcarPagadoBd({
      ...e,
      orderId,
      referencia,
      confirmarStock: confirmarStockPedido,
      encolarEnvio: (id, estado) => reintentarEnvioMasterShop(id, estado),
    }),
  );
}

/** Recuperar un expirado como contra entrega (D-068): solo administrador. */
export async function recuperarContraEntrega(orderId: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.cambiar_estado', orderId, (e) => recuperarContraEntregaBd({ ...e, orderId }));
}

/** Corregir el estado a mano (D-065): solo administrador. */
export async function cambiarEstado(orderId: string, estado: string, motivo: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.cambiar_estado', orderId, (e) => corregirEstadoBd({ ...e, orderId, estado, motivo }));
}

/** Nota interna: operador y administrador. */
export async function agregarNota(orderId: string, texto: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.nota', orderId, (e) => agregarNotaBd({ ...e, orderId, texto }));
}

/** Reintentar el envío a MasterShop: operador y administrador. */
export async function reintentarEnvio(orderId: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.reintentar_envio', orderId, (e) =>
    reintentarEnvioBd({ ...e, orderId, reintentar: (id, estado) => reintentarEnvioMasterShop(id, estado) }),
  );
}

/** Reimprimir la etiqueta: operador y administrador. */
export async function reimprimirEtiqueta(orderId: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.reimprimir', orderId, (e) => reimprimirEtiquetaBd({ ...e, orderId }));
}

/** Confirmar contra entrega con abono manual o sin abono (D-064): operador y administrador. */
export async function confirmarAbono(orderId: string, abono: string, referencia: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.confirmar_abono', orderId, (e) =>
    confirmarAbonoBd({ ...e, orderId, abono, referencia, encolarEnvio: (id, estado) => reintentarEnvioMasterShop(id, estado) }),
  );
}

/** Gestión del cliente por WhatsApp: operador y administrador. */
export async function cambiarGestion(orderId: string, gestion: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.gestion', orderId, async (e) => {
    const r = await cambiarGestionBd({ ...e, orderId, gestion });
    return r.ok ? { ok: true, mensaje: r.mensaje } : { ok: false, mensaje: r.mensaje };
  });
}

// ---------------------------------------------------------------------------
// Edición antes de MasterShop (D-070)
// ---------------------------------------------------------------------------

async function conPermisoEdicion<T extends { ok: boolean; mensaje?: string }>(
  accion: AccionId,
  orderId: string,
  ejecutar: (e: Entrada) => Promise<T>,
): Promise<T | { ok: false; mensaje: string }> {
  const entrada = await adminDeAccion('pedidos', accion);
  if ('error' in entrada) return { ok: false, mensaje: entrada.error.mensaje ?? 'No tienes permiso para esta acción.' };
  if (!UUID.test(orderId)) return { ok: false, mensaje: 'Identificador no válido.' };
  try {
    return await ejecutar({ cliente: crearClienteServicio(), actor: entrada.admin.userId, ip: await ipDelCliente() });
  } catch (e) {
    console.error('[panel] edición de pedido:', e instanceof Error ? e.message : 'error');
    return { ok: false, mensaje: 'No se pudo completar la acción. Inténtalo de nuevo.' };
  }
}

type LineaEntrada = { variant_id: string; cantidad: number };

/** Vista previa de los totales con los productos nuevos: solo administrador. No guarda nada. */
export async function previsualizarProductos(orderId: string, lineas: LineaEntrada[]): Promise<ResultadoVistaPrevia> {
  return conPermisoEdicion('pedidos.editar_productos', orderId, (e) =>
    previsualizarProductosBd({ ...e, fuente: fuenteSupabase, orderId, lineas }),
  );
}

/** Cambiar productos de un pedido contra entrega: solo administrador. */
export async function guardarProductos(orderId: string, lineas: LineaEntrada[], motivo: string, version: string): Promise<ResultadoEdicion> {
  const r = await conPermisoEdicion('pedidos.editar_productos', orderId, (e) =>
    editarProductosBd({ ...e, fuente: fuenteSupabase, recalcular: encolarRecalculoMetricas, orderId, lineas, motivo, versionLeida: version }),
  );
  revalidatePath(`/admin/pedidos/${orderId}`);
  revalidatePath('/admin/pedidos');
  return r;
}

/** Corregir dirección y contacto: operador y administrador. */
export async function guardarDireccion(orderId: string, datos: Record<string, string>, motivo: string, version: string): Promise<ResultadoEdicion> {
  const r = await conPermisoEdicion('pedidos.editar_direccion', orderId, (e) =>
    editarDireccionBd({ ...e, fuente: fuenteSupabase, orderId, datos, motivo, versionLeida: version }),
  );
  revalidatePath(`/admin/pedidos/${orderId}`);
  return r;
}

/** D-072: el equipo propio entregó un pedido de despacho interno. Operador y administrador. */
export async function marcarEntregadoInterno(orderId: string): Promise<ResultadoPedido> {
  return conPermiso('pedidos.entregar_interno', orderId, (e) => marcarEntregadoInternoBd({ ...e, orderId }));
}
