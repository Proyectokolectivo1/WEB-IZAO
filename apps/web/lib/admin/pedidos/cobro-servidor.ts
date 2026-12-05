import 'server-only';
/**
 * Reenviar el mensaje de confirmación y cambiar la gestión por WhatsApp de un pedido contra entrega (D-064). Cada
 * solicitud se audita.
 */
import { auditarCambio } from '@/lib/admin/auditoria';
import type { Cliente } from '../catalogo/taxonomias-servidor';
import {
  ESPERA_REENVIO_SEGUNDOS,
  GESTIONES_WHATSAPP,
  MENSAJE_ENCOLADO,
  evaluarCobro,
  type GestionWhatsapp,
  type PedidoCobro,
  type ResultadoEncolado,
} from './cobro';

type Ctx = { cliente: Cliente; actor: string; ip: string | null; ahora?: () => Date };

export const TIPO_EVENTO_REENVIO = 'cobro_reenvio_solicitado';

export type ResultadoCobro<T = Record<string, never>> =
  | ({ ok: true; mensaje?: string } & T)
  | { ok: false; mensaje: string };

async function cargar(cliente: Cliente, orderId: string): Promise<(PedidoCobro & { number: string }) | null> {
  const { data, error } = await cliente.from('orders').select('number, payment_method, status').eq('id', orderId).maybeSingle();
  if (error) throw new Error('No se pudo leer el pedido.');
  return (data as (PedidoCobro & { number: string }) | null) ?? null;
}

/**
 * Pide al worker que reenvíe el mensaje (job `cod.reenviar`). Un segundo clic dentro del minuto se rechaza; el tope
 * total de reenvíos por pedido lo aplica el worker.
 */
export async function reenviarCobroBd(
  args: Ctx & { orderId: string; encolar: (orderId: string) => Promise<ResultadoEncolado> },
): Promise<ResultadoCobro<{ resultado: ResultadoEncolado }>> {
  const { cliente, orderId, actor, ip } = args;
  const ahora = (args.ahora ?? (() => new Date()))();
  const pedido = await cargar(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  const estado = evaluarCobro(pedido);
  if (!estado.aplica) return { ok: false, mensaje: estado.motivo ?? 'No se puede reenviar el mensaje de este pedido.' };

  const desde = new Date(ahora.getTime() - ESPERA_REENVIO_SEGUNDOS * 1000).toISOString();
  const { data: recientes, error: e1 } = await cliente
    .from('order_events')
    .select('id')
    .eq('order_id', orderId)
    .eq('type', TIPO_EVENTO_REENVIO)
    .gte('created_at', desde)
    .limit(1);
  if (e1) return { ok: false, mensaje: 'No se pudo verificar el último reenvío. Inténtalo de nuevo.' };
  if (Array.isArray(recientes) && recientes.length > 0) {
    return { ok: false, mensaje: `Ya se pidió un reenvío hace menos de ${ESPERA_REENVIO_SEGUNDOS} segundos. Espera un momento.` };
  }

  let resultado: ResultadoEncolado;
  try {
    resultado = await args.encolar(orderId);
  } catch (e) {
    console.error('[panel] no se pudo encolar el mensaje:', e instanceof Error ? e.name : 'error');
    return { ok: false, mensaje: 'No se pudo poner el mensaje en cola. Inténtalo de nuevo en un momento.' };
  }

  const { error: e2 } = await cliente.from('order_events').insert({
    order_id: orderId,
    type: TIPO_EVENTO_REENVIO,
    payload: { resultado },
    actor: `admin:${actor}`,
  });
  if (e2) console.error('[panel] no se pudo registrar el evento de reenvío:', e2.code ?? 'error');
  await auditarCambio({
    actor,
    accion: 'pedido.cobro_reenviado',
    entidad: 'orders',
    entidadId: orderId,
    diff: { numero: pedido.number, resultado },
    ip,
  });
  return { ok: true, resultado, mensaje: MENSAJE_ENCOLADO[resultado] };
}

/** Marca en qué va la conversación con el cliente. Solo en pedidos contra entrega por confirmar. */
export async function cambiarGestionBd(args: Ctx & { orderId: string; gestion: string }): Promise<{ ok: boolean; mensaje: string }> {
  const { cliente, orderId, actor, ip } = args;
  if (!(GESTIONES_WHATSAPP as readonly string[]).includes(args.gestion)) return { ok: false, mensaje: 'Estado de gestión no válido.' };
  const gestion = args.gestion as GestionWhatsapp;
  const ahora = (args.ahora ?? (() => new Date()))();
  const { data, error } = await cliente
    .from('orders')
    .update({ wa_follow_up: gestion, wa_follow_up_by: actor, wa_follow_up_at: ahora.toISOString() })
    .eq('id', orderId)
    .eq('payment_method', 'cod')
    .eq('status', 'esperando_abono')
    .select('number');
  if (error) return { ok: false, mensaje: 'No se pudo guardar la gestión. Inténtalo de nuevo.' };
  const fila = (Array.isArray(data) ? data[0] : null) as { number: string } | null | undefined;
  if (!fila) return { ok: false, mensaje: 'El pedido ya no está por confirmar. Recarga la página.' };
  await auditarCambio({
    actor,
    accion: 'pedido.gestion_whatsapp',
    entidad: 'orders',
    entidadId: orderId,
    diff: { numero: fila.number, gestion },
    ip,
  });
  return { ok: true, mensaje: 'Gestión guardada.' };
}
