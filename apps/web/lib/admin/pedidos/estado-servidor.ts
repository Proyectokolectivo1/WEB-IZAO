import 'server-only';
/** Corrección manual del estado de un pedido (D-065): valida con `corregirEstado`, aplica atómico y audita. */
import { z } from 'zod';
import { corregirEstado, isOrderStatus } from '@izao/core/order-state';
import { encolarRecalculoMetricas } from '@/app/api/checkout/cola-metricas';
import { auditarCambio } from '@/lib/admin/auditoria';
import { aplicarEventoPedidoDb } from '@/lib/db/pedidos';
import type { Cliente } from '../catalogo/taxonomias-servidor';

const motivoSchema = z.string().trim().min(3, 'Escribe el motivo (mínimo 3 caracteres).').max(300, 'El motivo es demasiado largo (máximo 300).');

export async function corregirEstadoBd(args: {
  cliente: Cliente;
  actor: string;
  ip: string | null;
  orderId: string;
  estado: string;
  motivo: string;
  ahora?: () => Date;
  aplicar?: typeof aplicarEventoPedidoDb;
  recalcular?: (orderId: string) => Promise<void>;
}): Promise<{ ok: boolean; mensaje: string }> {
  const { cliente, actor, ip, orderId, estado } = args;
  const motivo = motivoSchema.safeParse(args.motivo);
  if (!motivo.success) return { ok: false, mensaje: motivo.error.issues[0]?.message ?? 'Motivo no válido.' };

  const [pedido, envio] = await Promise.all([
    cliente.from('orders').select('status, payment_method, paid_at').eq('id', orderId).maybeSingle(),
    cliente.from('shipments').select('tracking_code').eq('order_id', orderId).limit(1),
  ]);
  if (pedido.error || envio.error) return { ok: false, mensaje: 'No se pudo leer el pedido.' };
  const p = pedido.data as { status: string; payment_method: string; paid_at: string | null } | null;
  if (!p) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  if (!isOrderStatus(p.status) || !isOrderStatus(estado)) return { ok: false, mensaje: 'Estado no válido.' };

  const t = corregirEstado({
    from: p.status,
    to: estado,
    actor: `admin:${actor}`,
    motivo: motivo.data,
    contraEntrega: p.payment_method === 'cod',
    confirmado: p.paid_at !== null || Boolean((envio.data as { tracking_code: string | null }[] | null)?.[0]?.tracking_code),
  });
  if (!t.ok) return { ok: false, mensaje: 'Ese cambio de estado no está permitido para este pedido.' };

  const ahora = (args.ahora ?? (() => new Date()))();
  const r = await (args.aplicar ?? aplicarEventoPedidoDb)(orderId, t.event, {
    cancelled_at: null,
    ...(estado === 'entregado' ? { delivered_at: ahora.toISOString() } : {}),
  });
  if (!r.ok) return { ok: false, mensaje: 'El pedido cambió mientras tanto. Recarga la página e inténtalo de nuevo.' };

  try {
    await (args.recalcular ?? encolarRecalculoMetricas)(orderId);
  } catch (e) {
    console.error('[panel] no se pudo encolar el recálculo de métricas:', e instanceof Error ? e.name : 'error');
  }
  await auditarCambio({
    actor,
    accion: 'pedidos.estado_corregido',
    entidad: 'orders',
    entidadId: orderId,
    diff: { antes: { status: p.status }, despues: { status: estado }, motivo: motivo.data },
    ip,
  });
  return { ok: true, mensaje: 'Estado actualizado.' };
}
