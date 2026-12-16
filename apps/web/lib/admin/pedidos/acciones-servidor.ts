import 'server-only';
/**
 * Acciones operativas sobre un pedido desde el panel (§24.1): cancelar, marcar pagado, nota interna, reintentar el
 * envío a MasterShop y reimprimir la etiqueta. Cada una valida la entrada, aplica las reglas de negocio, deja rastro
 * en `order_events` (cuando corresponde) y en `audit_log`. El permiso lo verifica la Server Action que las llama.
 *
 * Los cambios de estado pasan siempre por `transicionar` (reglas) + `aplicarEventoPedidoDb` (una transacción que
 * solo cambia el estado si sigue siendo el que se leyó). Las dependencias externas (MasterShop, Redis, stock) se
 * inyectan para poder probarlas.
 */
import { formatMoney, money, type CurrencyCode } from '@izao/core/money';
import { transicionar, type OrderStatus } from '@izao/core/order-state';
import { urlEtiquetaSegura, type ResultadoReintentoEnvio } from '@izao/mastershop';
import { z } from 'zod';
import { encolarRecalculoMetricas } from '@/app/api/checkout/cola-metricas';
import { auditarCambio } from '@/lib/admin/auditoria';
import { aplicarEventoPedidoDb, type ResultadoTransicion } from '@/lib/db/pedidos';
import {
  cancelarPedidoDb,
  confirmarAbonoDb,
  type EntradaCancelar,
  type EntradaConfirmarAbono,
  type ResultadoCancelar,
  type ResultadoConfirmarAbono,
} from '@/lib/db/panel-atomicas';
import { leerAbono } from './cobro';
import { textoReembolso } from './reembolso';
import type { Cliente } from '../catalogo/taxonomias-servidor';

type Ctx = {
  cliente: Cliente;
  actor: string;
  ip: string | null;
  ahora?: () => Date;
  /** Encola `metrics.recompute_day` del pedido (§21.4). Por defecto, el productor de la web. */
  recalcular?: (orderId: string) => Promise<void>;
};

/** Best effort: si Redis falla, el cambio del pedido ya está hecho y el nocturno `metrics.recompute_recent` lo corrige. */
async function recalcularMetricas(args: Pick<Ctx, 'recalcular'>, orderId: string): Promise<void> {
  try {
    await (args.recalcular ?? encolarRecalculoMetricas)(orderId);
  } catch (e) {
    console.error('[panel] no se pudo encolar el recálculo de métricas:', e instanceof Error ? e.name : 'error');
  }
}
export type ResultadoPedido = { ok: true; mensaje: string } | { ok: false; mensaje: string };
export type AplicarEvento = (
  orderId: string,
  evento: Parameters<typeof aplicarEventoPedidoDb>[1],
  fechas?: Parameters<typeof aplicarEventoPedidoDb>[2],
) => Promise<ResultadoTransicion>;

export const TIPO_EVENTO_NOTA = 'nota_interna';
export const TIPO_EVENTO_REINTENTO = 'reintento_envio_solicitado';

const motivoSchema = z.string().trim().min(3, 'Escribe el motivo (mínimo 3 caracteres).').max(300, 'El motivo es demasiado largo (máximo 300).');
const referenciaSchema = z.string().trim().min(3, 'Escribe la referencia del pago (mínimo 3 caracteres).').max(200, 'La referencia es demasiado larga (máximo 200).');
const notaSchema = z.string().trim().min(1, 'Escribe la nota.').max(1000, 'La nota es demasiado larga (máximo 1000).');

function primerError(r: { success: false; error: z.ZodError }): string {
  return r.error.issues[0]?.message ?? 'Datos no válidos.';
}

type PedidoBasico = { number: string; status: string; payment_method: string; country_code?: string | null; currency_code?: string | null };

async function leerPedido(cliente: Cliente, orderId: string): Promise<PedidoBasico | null> {
  const { data, error } = await cliente
    .from('orders')
    .select('number, status, payment_method, country_code, currency_code')
    .eq('id', orderId)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer el pedido.');
  return (data as PedidoBasico | null) ?? null;
}

type EnvioBasico = {
  id: string;
  provider_order_id: number | null;
  provider_status_id: number | null;
  label_local_path: string | null;
  label_url: string | null;
};

async function leerEnvio(cliente: Cliente, orderId: string): Promise<EnvioBasico | null> {
  const { data, error } = await cliente
    .from('shipments')
    .select('id, provider_order_id, provider_status_id, label_local_path, label_url')
    .eq('order_id', orderId)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer el envío.');
  return (data as EnvioBasico | null) ?? null;
}

function mensajeTransicion(r: Exclude<ResultadoTransicion, { ok: true }>): string {
  if (r.motivo === 'estado_cambiado') return 'El pedido cambió de estado mientras lo gestionabas. Recarga la página para ver el estado actual.';
  if (r.motivo === 'pedido_inexistente') return 'Ese pedido ya no existe.';
  return 'No se pudo cambiar el estado del pedido. Inténtalo de nuevo.';
}

// ---------------------------------------------------------------------------
// Cancelar
// ---------------------------------------------------------------------------

/** Estados de MasterShop en los que aún se puede cancelar desde nuestro lado: 1 (creada) y 2 (confirmada). */
const ESTADOS_CANCELABLES_REMOTOS: readonly number[] = [1, 2];
const ESTADO_REMOTO_CANCELADO = 9;
/**
 * D-061: tras «Reintentar envío» el job `carrier.create` puede estar creando el pedido en MasterShop. Cancelar en ese
 * momento dejaría un envío vivo para un pedido cancelado (y quizá reembolsado): se espera a que el reintento termine.
 */
const ESPERA_TRAS_REINTENTO_MS = 2 * 60_000;

async function hayReintentoReciente(cliente: Cliente, orderId: string, ahora: Date): Promise<boolean> {
  const { data, error } = await cliente
    .from('order_events')
    .select('id')
    .eq('order_id', orderId)
    .eq('type', TIPO_EVENTO_REINTENTO)
    .gte('created_at', new Date(ahora.getTime() - ESPERA_TRAS_REINTENTO_MS).toISOString())
    .limit(1);
  if (error) throw new Error('No se pudo leer la línea de tiempo del pedido.');
  return Array.isArray(data) && data.length > 0;
}

export type CancelarDb = (entrada: EntradaCancelar) => Promise<ResultadoCancelar>;

/**
 * Cancela un pedido. Si el envío está en MasterShop (estado 1 o 2) se cancela allá primero (es externo y no puede ir en la
 * transacción); luego `cancelar_pedido` hace en UNA transacción el cambio de estado, el evento y la liberación de la
 * reserva de stock, solo si el pedido sigue en el estado que se leyó.
 */
export async function cancelarPedidoBd(
  args: Ctx & {
    orderId: string;
    motivo: string;
    /** `pais` = país del pedido: cada país tiene su propia llave de MasterShop (D-052). */
    cancelarEnMasterShop: (providerOrderId: number, pais: 'CO' | 'EC') => Promise<void>;
    cancelar?: CancelarDb;
  },
): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const motivo = motivoSchema.safeParse(args.motivo);
  if (!motivo.success) return { ok: false, mensaje: primerError(motivo) };
  const ahora = (args.ahora ?? (() => new Date()))();
  const cancelar = args.cancelar ?? cancelarPedidoDb;

  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };

  const t = transicionar({ from: pedido.status as OrderStatus, to: 'cancelado', actor: `admin:${actor}`, payload: { motivo: motivo.data } });
  if (!t.ok) return { ok: false, mensaje: `Este pedido no se puede cancelar desde el estado "${pedido.status}".` };
  if (pedido.status === 'error_transportadora' && (await hayReintentoReciente(cliente, orderId, ahora))) {
    return {
      ok: false,
      mensaje: 'Hace menos de 2 minutos se pidió un reintento de envío a MasterShop. Espera a que termine y vuelve a intentarlo; no se cambió nada.',
    };
  }

  const envio = await leerEnvio(cliente, orderId);
  let canceladoEnMasterShop = false;
  if (envio && envio.provider_order_id !== null && envio.provider_status_id !== ESTADO_REMOTO_CANCELADO) {
    if (envio.provider_status_id === null || !ESTADOS_CANCELABLES_REMOTOS.includes(envio.provider_status_id)) {
      return {
        ok: false,
        mensaje:
          'El envío ya avanzó en MasterShop y no se puede cancelar desde aquí. Cancélalo en MasterShop: el pedido se actualizará solo cuando ellos lo confirmen.',
      };
    }
    // Cada país tiene su llave de MasterShop: sin país del pedido no se adivina (fallar cerrado, no usar la de Colombia).
    const paisPedido = pedido.country_code;
    if (paisPedido !== 'CO' && paisPedido !== 'EC') {
      return { ok: false, mensaje: 'No se pudo saber el país de este pedido, así que no se puede cancelar en MasterShop desde aquí. No se cambió nada; revisa el pedido o cancélalo directamente en MasterShop.' };
    }
    try {
      await args.cancelarEnMasterShop(envio.provider_order_id, paisPedido);
      canceladoEnMasterShop = true;
    } catch (e) {
      console.error('[panel] no se pudo cancelar en MasterShop:', e instanceof Error ? e.name : 'error');
      if (esEstadoNoEditable(e)) {
        // D-044: MasterShop confirma solo (estado 3) y por API solo se cancela en 1 y 2; nuestro estado local iba atrasado.
        return {
          ok: false,
          mensaje: `El pedido ya avanzó en MasterShop y no se puede cancelar desde aquí. Cancélalo directamente en MasterShop (pedido ${envio.provider_order_id}); Izao se actualizará cuando ellos lo confirmen. Este pedido no se cambió.`,
        };
      }
      return { ok: false, mensaje: 'MasterShop no aceptó la cancelación. No se cambió nada; inténtalo de nuevo o cancélalo allá.' };
    }
  }

  const r = await cancelar({
    order_id: orderId,
    from_status: pedido.status as OrderStatus,
    actor: `admin:${actor}`,
    motivo: motivo.data,
    cancelled_at: ahora.toISOString(),
  });
  if (!r.ok) {
    const extra = canceladoEnMasterShop ? ' La cancelación en MasterShop sí se hizo; el pedido se sincronizará.' : '';
    return { ok: false, mensaje: mensajeCancelacion(r.motivo) + extra };
  }

  // D-061: `cancelar_pedido` dejó la alerta `reembolso_manual_pendiente` en la misma transacción; aquí se avisa.
  const pagosReembolso = r.pagos_a_reembolsar ?? [];
  const reembolso =
    r.reembolso_pendiente === true
      ? textoReembolso(
          pagosReembolso.map((x) => ({ provider: x.provider, amount: x.amount, status: 'approved', provider_reference: x.provider_reference })),
          pagosReembolso[0]?.currency_code ?? pedido.currency_code ?? 'COP',
          pagosReembolso.length === 0,
        )
      : null;

  await recalcularMetricas(args, orderId);
  await auditarCambio({
    actor,
    accion: 'pedido.cancelado',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: {
      numero: pedido.number,
      antes: { status: pedido.status },
      despues: { status: 'cancelado' },
      motivo: motivo.data,
      cancelado_en_mastershop: canceladoEnMasterShop,
      stock_estado: r.stock_estado,
      stock_liberado: r.stock_liberado,
      stock_devuelto: r.stock_devuelto,
      unidades_devueltas: r.unidades_devueltas,
      stock_retenido: r.stock_retenido,
      ...(r.reembolso_pendiente === undefined
        ? {}
        : {
            reembolso_pendiente: r.reembolso_pendiente,
            pagos_a_reembolsar: pagosReembolso.map((x) => ({
              payment_id: x.payment_id,
              provider: x.provider,
              purpose: x.purpose,
              amount: x.amount,
              currency_code: x.currency_code,
              provider_reference: x.provider_reference,
            })),
          }),
    },
  });
  return {
    ok: true,
    mensaje: reembolso ? `Pedido cancelado. ${reembolso} Hazlo en el proveedor y deja una nota con el comprobante.` : 'Pedido cancelado.',
  };
}

/** `MasterShopError` con `kind: 'estado_no_editable'` (409 del `PUT`: el pedido ya no está en 1 o 2). Sin importar la clase: sobrevive a límites de módulo. */
function esEstadoNoEditable(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { kind?: unknown }).kind === 'estado_no_editable';
}

function mensajeCancelacion(motivo: 'transicion_invalida' | 'estado_cambiado' | 'pedido_inexistente' | 'datos_invalidos'): string {
  if (motivo === 'estado_cambiado') return 'El pedido cambió de estado mientras lo gestionabas. Recarga la página para ver el estado actual.';
  if (motivo === 'pedido_inexistente') return 'Ese pedido ya no existe.';
  if (motivo === 'transicion_invalida') return 'Este pedido ya no se puede cancelar desde su estado actual.';
  return 'No se pudo cancelar el pedido. Inténtalo de nuevo.';
}

// ---------------------------------------------------------------------------
// Marcar pagado
// ---------------------------------------------------------------------------

export async function marcarPagadoBd(
  args: Ctx & {
    orderId: string;
    referencia: string;
    /** Descuenta definitivamente el stock reservado. `false` si no alcanza. */
    confirmarStock: (orderId: string) => Promise<boolean>;
    encolarEnvio: (orderId: string, estado: string) => Promise<ResultadoReintentoEnvio>;
    aplicar?: AplicarEvento;
  },
): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const referencia = referenciaSchema.safeParse(args.referencia);
  if (!referencia.success) return { ok: false, mensaje: primerError(referencia) };
  const ahora = (args.ahora ?? (() => new Date()))();
  const aplicar = args.aplicar ?? aplicarEventoPedidoDb;

  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  // Regla del negocio (§24.1): solo se marca pagado a mano un pedido que espera confirmación manual.
  // Un expirado también (D-068): el cliente pagó por fuera después de vencerse el pedido.
  const desde = pedido.status;
  if (desde !== 'pendiente_manual' && desde !== 'expirado') {
    return { ok: false, mensaje: 'Solo se puede marcar como pagado un pedido en "Pendiente manual" o "Expirado".' };
  }
  const t = transicionar({
    from: desde,
    to: 'pagado',
    actor: `admin:${actor}`,
    payload: { motivo: 'pago_manual', referencia: referencia.data },
  });
  if (!t.ok) return { ok: false, mensaje: t.error.message };

  let hayStock: boolean;
  try {
    hayStock = await args.confirmarStock(orderId);
  } catch (e) {
    console.error('[panel] no se pudo confirmar el stock:', e instanceof Error ? e.name : 'error');
    return { ok: false, mensaje: 'No se pudo confirmar el stock del pedido. No se cambió nada; inténtalo de nuevo.' };
  }
  if (!hayStock) return { ok: false, mensaje: 'Ya no hay stock suficiente para este pedido. No se marcó como pagado.' };

  const r = await aplicar(orderId, t.event, { paid_at: ahora.toISOString() });
  if (!r.ok) return { ok: false, mensaje: mensajeTransicion(r) };
  await recalcularMetricas(args, orderId);

  let envio: 'encolado' | 'ya_pendiente' | 'fallo';
  try {
    const e = await args.encolarEnvio(orderId, 'pagado');
    envio = e === 'estado_invalido' ? 'fallo' : e;
  } catch (e) {
    console.error('[panel] no se pudo encolar el envío tras el pago manual:', e instanceof Error ? e.name : 'error');
    envio = 'fallo';
  }
  await auditarCambio({
    actor,
    accion: 'pedido.marcado_pagado',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: { numero: pedido.number, antes: { status: desde }, despues: { status: 'pagado' }, referencia: referencia.data, envio },
  });
  return {
    ok: true,
    mensaje:
      envio === 'fallo'
        ? 'Pedido marcado como pagado, pero no se pudo poner en cola el envío a MasterShop. Usa "Reintentar envío".'
        : 'Pedido marcado como pagado. El envío a MasterShop quedó en cola.',
  };
}

// ---------------------------------------------------------------------------
// Recuperar un expirado como contra entrega (D-068)
// ---------------------------------------------------------------------------

/**
 * Pasa un pedido expirado a contra entrega «por confirmar»; después se confirma como cualquier otro (D-064), que es
 * cuando vuelve a apartar el stock. No aplica a pedidos con recargo de financiación: su total cambiaría.
 */
export async function recuperarContraEntregaBd(args: Ctx & { orderId: string; aplicar?: AplicarEvento }): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const { data, error } = await cliente
    .from('orders')
    .select('number, status, country_code, payment_method, total_customer, financing_surcharge_amount')
    .eq('id', orderId)
    .maybeSingle();
  if (error) return { ok: false, mensaje: 'No se pudo leer el pedido.' };
  const p = data as { number: string; status: string; country_code: string; payment_method: string; total_customer: number; financing_surcharge_amount: number } | null;
  if (!p || p.status !== 'expirado') return { ok: false, mensaje: 'Solo se recupera un pedido expirado.' };
  if (Number(p.financing_surcharge_amount) > 0) {
    return { ok: false, mensaje: 'Este pedido tiene recargo de financiación. Regístralo de nuevo con «Crear pedido».' };
  }
  const ajustes = await cliente.from('country_settings').select('cod_enabled, cod_deposit_amount').eq('country_code', p.country_code).maybeSingle();
  const cs = ajustes.data as { cod_enabled: boolean; cod_deposit_amount: number } | null;
  if (ajustes.error || !cs?.cod_enabled) return { ok: false, mensaje: 'Contra entrega no está disponible en ese país.' };
  const t = transicionar({ from: 'expirado', to: 'esperando_abono', actor: `admin:${actor}`, payload: { motivo: 'recuperado_contra_entrega' } });
  if (!t.ok) return { ok: false, mensaje: t.error.message };

  const total = Number(p.total_customer);
  const abono = Math.min(Number(cs.cod_deposit_amount), total);
  const cambio = await cliente
    .from('orders')
    .update({ payment_method: 'cod', cod_deposit_amount: abono, cod_collect_amount: total - abono })
    .eq('id', orderId)
    .eq('status', 'expirado');
  if (cambio.error) return { ok: false, mensaje: 'No se pudo cambiar la forma de pago. No se cambió nada.' };
  const r = await (args.aplicar ?? aplicarEventoPedidoDb)(orderId, t.event, {});
  if (!r.ok) return { ok: false, mensaje: mensajeTransicion(r) };
  await recalcularMetricas(args, orderId);
  await auditarCambio({
    actor,
    accion: 'pedido.recuperado_contra_entrega',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: { numero: p.number, antes: { status: 'expirado', payment_method: p.payment_method }, despues: { status: 'esperando_abono', payment_method: 'cod' } },
  });
  return { ok: true, mensaje: 'Pedido recuperado como contra entrega. Confírmalo para despacharlo.' };
}

// ---------------------------------------------------------------------------
// Confirmar contra entrega (D-064)
// ---------------------------------------------------------------------------

const MENSAJE_CONFIRMAR: Record<Extract<ResultadoConfirmarAbono, { ok: false }>['motivo'], string> = {
  datos_invalidos: 'El valor del abono no es válido.',
  pedido_inexistente: 'Ese pedido ya no existe.',
  estado_cambiado: 'El pedido cambió de estado mientras lo gestionabas. Recarga la página.',
  abono_excede_total: 'El abono debe ser menor que el total del pedido.',
  pago_ya_registrado: 'Este pedido ya tiene un pago aprobado. Revisa la sección de pagos.',
  sin_stock: 'Ya no hay stock suficiente para este pedido. No se cambió nada.',
};

/** Registra el abono que acordó el asesor (`'0'` = sin abono) y manda el pedido a MasterShop. */
export async function confirmarAbonoBd(
  args: Ctx & {
    orderId: string;
    abono: string;
    referencia: string;
    encolarEnvio: (orderId: string, estado: string) => Promise<ResultadoReintentoEnvio>;
    confirmar?: (e: EntradaConfirmarAbono) => Promise<ResultadoConfirmarAbono>;
  },
): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  if (typeof args.abono !== 'string' || typeof args.referencia !== 'string') {
    return { ok: false, mensaje: MENSAJE_CONFIRMAR.datos_invalidos };
  }
  const referencia = args.referencia.trim();
  if (referencia.length > 200) return { ok: false, mensaje: 'La referencia es demasiado larga (máximo 200).' };

  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  if (pedido.payment_method !== 'cod' || pedido.status !== 'esperando_abono') {
    return { ok: false, mensaje: 'Solo se confirma un pedido contra entrega que esté por confirmar.' };
  }
  const moneda = pedido.currency_code as CurrencyCode;
  const abono = leerAbono(args.abono, moneda);
  if (abono === null) return { ok: false, mensaje: MENSAJE_CONFIRMAR.datos_invalidos };

  let r: ResultadoConfirmarAbono;
  try {
    r = await (args.confirmar ?? confirmarAbonoDb)({
      order_id: orderId,
      actor: `admin:${actor}`,
      abono,
      ...(referencia ? { referencia } : {}),
    });
  } catch (e) {
    console.error('[panel] no se pudo confirmar el pedido contra entrega:', e instanceof Error ? e.name : 'error');
    return { ok: false, mensaje: 'No se pudo confirmar el pedido. Recarga la página antes de reintentar.' };
  }
  if (!r.ok) return { ok: false, mensaje: MENSAJE_CONFIRMAR[r.motivo] };
  await recalcularMetricas(args, orderId);

  let envio: 'encolado' | 'ya_pendiente' | 'fallo';
  try {
    const e = await args.encolarEnvio(orderId, 'abono_pagado');
    envio = e === 'estado_invalido' ? 'fallo' : e;
  } catch (e) {
    console.error('[panel] no se pudo encolar el envío tras confirmar:', e instanceof Error ? e.name : 'error');
    envio = 'fallo';
  }
  await auditarCambio({
    actor,
    accion: abono === 0n ? 'pedido.confirmado_sin_abono' : 'pedido.abono_confirmado',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: { numero: pedido.number, abono: r.abono, recaudo: r.recaudo, ...(referencia ? { referencia } : {}), envio },
  });
  const recaudo = formatMoney(money(BigInt(r.recaudo), moneda));
  return {
    ok: true,
    mensaje:
      envio === 'fallo'
        ? `Pedido confirmado (a cobrar ${recaudo}), pero no se pudo poner en cola el envío a MasterShop. Usa "Reintentar envío".`
        : `Pedido confirmado: se cobrarán ${recaudo} al entregar. El envío a MasterShop quedó en cola.`,
  };
}

// ---------------------------------------------------------------------------
// Nota interna
// ---------------------------------------------------------------------------

export async function agregarNotaBd(args: Ctx & { orderId: string; texto: string }): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const texto = notaSchema.safeParse(args.texto);
  if (!texto.success) return { ok: false, mensaje: primerError(texto) };
  const { data, error } = await cliente.from('orders').select('number').eq('id', orderId).maybeSingle();
  if (error) throw new Error('No se pudo leer el pedido.');
  if (!data) return { ok: false, mensaje: 'Ese pedido ya no existe.' };

  const { error: e2 } = await cliente
    .from('order_events')
    .insert({ order_id: orderId, type: TIPO_EVENTO_NOTA, payload: { texto: texto.data }, actor: `admin:${actor}` });
  if (e2) {
    console.error('[panel] no se pudo guardar la nota:', e2.code ?? 'error');
    return { ok: false, mensaje: 'No se pudo guardar la nota. Inténtalo de nuevo.' };
  }
  await auditarCambio({
    actor,
    accion: 'pedido.nota_agregada',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: { numero: (data as { number: string }).number, largo: texto.data.length },
  });
  return { ok: true, mensaje: 'Nota guardada.' };
}

// ---------------------------------------------------------------------------
// Reintentar envío a MasterShop
// ---------------------------------------------------------------------------

export const MENSAJE_REINTENTO: Record<ResultadoReintentoEnvio, string> = {
  encolado: 'Reintento en cola. En unos segundos el pedido pasará a "Enviado a transportadora" o mostrará el error.',
  ya_pendiente: 'Ya hay un reintento en curso para este pedido. Espera unos segundos.',
  estado_invalido: 'Solo se puede reintentar el envío de pedidos pagados, con abono pagado o con error de transportadora.',
};

export async function reintentarEnvioBd(
  args: Ctx & { orderId: string; reintentar: (orderId: string, estado: string) => Promise<ResultadoReintentoEnvio> },
): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };

  let resultado: ResultadoReintentoEnvio;
  try {
    resultado = await args.reintentar(orderId, pedido.status);
  } catch (e) {
    console.error('[panel] no se pudo encolar el reintento de envío:', e instanceof Error ? e.name : 'error');
    return { ok: false, mensaje: 'No se pudo poner el reintento en cola. Inténtalo de nuevo en un momento.' };
  }
  if (resultado === 'encolado') {
    const { error } = await cliente
      .from('order_events')
      .insert({ order_id: orderId, type: TIPO_EVENTO_REINTENTO, payload: { desde: pedido.status }, actor: `admin:${actor}` });
    if (error) console.error('[panel] no se pudo registrar el evento de reintento:', error.code ?? 'error');
    await auditarCambio({ actor, accion: 'pedido.envio_reintentado', entidad: 'orders', entidadId: orderId, ip, diff: { numero: pedido.number, desde: pedido.status } });
  }
  return { ok: resultado !== 'estado_invalido', mensaje: MENSAJE_REINTENTO[resultado] };
}

// ---------------------------------------------------------------------------
// Reimprimir etiqueta
// ---------------------------------------------------------------------------

/**
 * Crea un trabajo de impresión de la etiqueta con `requested_by = admin:<id>`. Nunca `auto`: el índice único de
 * etiquetas automáticas solo cubre `auto`, y el agente trata distinto la reimpresión manual (se imprime aunque ya
 * haya salido una vez).
 */
export async function reimprimirEtiquetaBd(args: Ctx & { orderId: string }): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  const envio = await leerEnvio(cliente, orderId);
  if (!envio) return { ok: false, mensaje: 'Este pedido aún no tiene envío en MasterShop.' };
  // D-051: sin copia local sirve la URL de MasterShop (el agente la descarga desde su PC); debe pasar la lista de hosts.
  if (!envio.label_local_path && !urlEtiquetaSegura(envio.label_url)) {
    return { ok: false, mensaje: 'La etiqueta todavía no está disponible. Espera a que MasterShop la genere.' };
  }

  const { data: enCola, error: e1 } = await cliente
    .from('print_jobs')
    .select('id')
    .eq('shipment_id', envio.id)
    .eq('type', 'label')
    .in('status', ['queued', 'claimed'])
    .limit(1);
  if (e1) return { ok: false, mensaje: 'No se pudo verificar la cola de impresión. Inténtalo de nuevo.' };
  if (Array.isArray(enCola) && enCola.length > 0) {
    return { ok: false, mensaje: 'Ya hay una impresión de esta etiqueta en cola. Espera a que el agente la procese.' };
  }

  const { error } = await cliente
    .from('print_jobs')
    .insert({ order_id: orderId, shipment_id: envio.id, type: 'label', status: 'queued', requested_by: `admin:${actor}` });
  if (error) {
    console.error('[panel] no se pudo crear el trabajo de impresión:', error.code ?? 'error');
    return { ok: false, mensaje: 'No se pudo poner la etiqueta en la cola de impresión. Inténtalo de nuevo.' };
  }
  await auditarCambio({ actor, accion: 'pedido.etiqueta_reimpresa', entidad: 'orders', entidadId: orderId, ip, diff: { numero: pedido.number, shipment_id: envio.id } });
  return { ok: true, mensaje: 'Etiqueta en la cola de impresión. El agente la imprimirá en unos segundos.' };
}

// ---------------------------------------------------------------------------
// Despacho interno (D-072)
// ---------------------------------------------------------------------------

/** El equipo propio entregó el pedido: `despacho_interno → entregado`. En contra entrega, el recaudo ya se cobró. */
export async function marcarEntregadoInternoBd(
  args: Ctx & { orderId: string; aplicar?: typeof aplicarEventoPedidoDb },
): Promise<ResultadoPedido> {
  const { cliente, actor, ip, orderId } = args;
  const pedido = await leerPedido(cliente, orderId);
  if (!pedido) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  if (pedido.status !== 'despacho_interno') return { ok: false, mensaje: 'Solo se marca entregado un pedido de despacho interno.' };
  const t = transicionar({ from: 'despacho_interno', to: 'entregado', actor: `admin:${actor}`, payload: { motivo: 'entregado_despacho_interno' } });
  if (!t.ok) return { ok: false, mensaje: t.error.message };
  const ahora = (args.ahora ?? (() => new Date()))();
  const r = await (args.aplicar ?? aplicarEventoPedidoDb)(orderId, t.event, { delivered_at: ahora.toISOString() });
  if (!r.ok) return { ok: false, mensaje: mensajeTransicion(r) };
  await recalcularMetricas(args, orderId);
  await auditarCambio({
    actor,
    accion: 'pedido.entregado_interno',
    entidad: 'orders',
    entidadId: orderId,
    ip,
    diff: { numero: pedido.number, antes: { status: 'despacho_interno' }, despues: { status: 'entregado' } },
  });
  return { ok: true, mensaje: 'Pedido marcado como entregado.' };
}
