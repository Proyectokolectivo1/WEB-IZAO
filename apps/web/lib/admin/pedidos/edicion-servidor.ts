import 'server-only';
/**
 * Edición de un pedido desde el panel (D-070): lee el pedido, recalcula con `calcularEdicion` y guarda con la RPC
 * atómica `editar_pedido_panel` (dirección, productos, totales y stock en una transacción). El permiso lo verifica la
 * Server Action. Precios, variantes, ubicación y código se leen con la misma fuente del checkout.
 */
import { z } from 'zod';
import { formatMoney, money, type CountryCode } from '@izao/core/money';
import { auditarCambio } from '@/lib/admin/auditoria';
import type { FuenteCheckout } from '@/lib/checkout/fuente';
import {
  calcularEdicion,
  esquemaDireccion,
  lineasEdicionSchema,
  mensajeMotivoEdicion,
  puedeEditarDireccion,
  puedeEditarProductos,
  type PedidoParaEditar,
} from './edicion';
import type { Cliente } from '../catalogo/taxonomias-servidor';

export type ResultadoEdicion = { ok: true; mensaje: string } | { ok: false; mensaje: string; errores?: Record<string, string> };

type Ctx = {
  cliente: Cliente;
  actor: string;
  ip: string | null;
  fuente: Pick<FuenteCheckout, 'configPais' | 'variantes' | 'codigo' | 'ubicacion'>;
  /** Encola `metrics.recompute_day` del pedido; best effort. */
  recalcular?: (orderId: string) => Promise<void>;
};

const motivoSchema = z.string().trim().min(3, 'Escribe el motivo del cambio (mínimo 3 caracteres).').max(300, 'Máximo 300 caracteres.');

type FilaPedido = {
  number: string;
  status: string;
  payment_method: string;
  country_code: CountryCode;
  cod_deposit_amount: number | string;
  cod_collect_amount: number | string;
  total_customer: number | string;
  created_at: string;
  updated_at: string;
  discount_code_text: string | null;
};

async function leer(cliente: Cliente, orderId: string): Promise<FilaPedido | null> {
  const { data, error } = await cliente
    .from('orders')
    .select('number, status, payment_method, country_code, cod_deposit_amount, cod_collect_amount, total_customer, created_at, updated_at, discount_code_text')
    .eq('id', orderId)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer el pedido.');
  return (data as FilaPedido | null) ?? null;
}

async function llamar(cliente: Cliente, p: Record<string, unknown>): Promise<{ ok: boolean; motivo?: string }> {
  const { data, error } = await cliente.rpc('editar_pedido_panel', { p });
  if (error) throw new Error('No se pudo guardar el pedido.');
  return (data ?? { ok: false }) as { ok: boolean; motivo?: string };
}

function primerError(e: z.ZodError): string {
  return e.issues[0]?.message ?? 'Datos no válidos.';
}

async function despues(ctx: Ctx, orderId: string): Promise<void> {
  try {
    await ctx.recalcular?.(orderId);
  } catch {
    // El nocturno `metrics.recompute_recent` lo corrige.
  }
}

export type ResultadoVistaPrevia =
  | { ok: true; total: string; recaudo: string; abono: string; antesTotal: string; antesRecaudo: string }
  | { ok: false; mensaje: string };

type Calculado = { fila: FilaPedido; calc: Extract<ReturnType<typeof calcularEdicion>, { ok: true }> };

async function calcular(args: Ctx & { orderId: string; lineas: unknown }): Promise<Calculado | { ok: false; mensaje: string }> {
  const lineas = lineasEdicionSchema.safeParse(args.lineas);
  if (!lineas.success) return { ok: false, mensaje: primerError(lineas.error) };
  const fila = await leer(args.cliente, args.orderId);
  if (!fila) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  const pedido: PedidoParaEditar = {
    status: fila.status,
    payment_method: fila.payment_method,
    country_code: fila.country_code,
    cod_deposit_amount: BigInt(fila.cod_deposit_amount),
    created_at: new Date(fila.created_at),
    discount_code_text: fila.discount_code_text,
  };
  if (!puedeEditarProductos(pedido)) {
    return { ok: false, mensaje: 'Solo se pueden cambiar los productos de un pedido contra entrega que aún no está en MasterShop.' };
  }

  const [config, variantes, codigo] = await Promise.all([
    args.fuente.configPais(pedido.country_code),
    args.fuente.variantes(pedido.country_code, lineas.data.map((l) => l.variant_id)),
    pedido.discount_code_text ? args.fuente.codigo(pedido.discount_code_text) : Promise.resolve(null),
  ]);
  if (!config) return { ok: false, mensaje: 'No se encontró la configuración del país.' };

  const calc = calcularEdicion({ pedido, lineas: lineas.data, variantes, config, codigo });
  if (!calc.ok) return calc;
  return { fila, calc };
}

/** Lo que quedaría el pedido con estos productos, sin guardar nada (paso de confirmación del panel). */
export async function previsualizarProductosBd(args: Ctx & { orderId: string; lineas: unknown }): Promise<ResultadoVistaPrevia> {
  const c = await calcular(args);
  if ('ok' in c) return c;
  const { fila, calc } = c;
  const moneda = fila.country_code === 'CO' ? 'COP' : 'USD';
  const f = (v: bigint | string | number) => formatMoney(money(BigInt(v), moneda));
  return {
    ok: true,
    total: f(calc.total),
    recaudo: f(calc.recaudo),
    abono: f(calc.totales.cod_deposit_amount),
    antesTotal: f(fila.total_customer),
    antesRecaudo: f(fila.cod_collect_amount),
  };
}

/** Cambia los productos de un pedido contra entrega y recalcula totales y lo que se cobra al entregar. */
export async function editarProductosBd(
  args: Ctx & { orderId: string; lineas: unknown; motivo: string; versionLeida: string },
): Promise<ResultadoEdicion> {
  const motivo = motivoSchema.safeParse(args.motivo);
  if (!motivo.success) return { ok: false, mensaje: primerError(motivo.error) };
  const c = await calcular(args);
  if ('ok' in c) return c;
  const { fila, calc } = c;

  const r = await llamar(args.cliente, {
    order_id: args.orderId,
    actor: `admin:${args.actor}`,
    motivo: motivo.data,
    updated_at: args.versionLeida,
    items: calc.items,
    totales: calc.totales,
  });
  if (!r.ok) return { ok: false, mensaje: mensajeMotivoEdicion(r.motivo) };

  await auditarCambio({
    actor: args.actor,
    accion: 'pedido.productos_editados',
    entidad: 'orders',
    entidadId: args.orderId,
    ip: args.ip,
    diff: { numero: fila.number, motivo: motivo.data, total: calc.totales.total_customer, recaudo: calc.totales.cod_collect_amount },
  });
  await despues(args, args.orderId);
  return { ok: true, mensaje: 'Productos actualizados. El valor a cobrar al entregar se recalculó.' };
}

/** Corrige contacto y dirección de envío (p. ej. cuando MasterShop rechazó la dirección). */
export async function editarDireccionBd(
  args: Ctx & { orderId: string; datos: Record<string, unknown>; motivo: string; versionLeida: string },
): Promise<ResultadoEdicion> {
  const motivo = motivoSchema.safeParse(args.motivo);
  if (!motivo.success) return { ok: false, mensaje: primerError(motivo.error) };
  const fila = await leer(args.cliente, args.orderId);
  if (!fila) return { ok: false, mensaje: 'Ese pedido ya no existe.' };
  if (!puedeEditarDireccion(fila)) {
    return { ok: false, mensaje: 'La dirección solo se puede corregir antes de que el pedido llegue a MasterShop.' };
  }

  const d = esquemaDireccion(fila.country_code).safeParse(args.datos);
  if (!d.success) {
    const errores: Record<string, string> = {};
    for (const i of d.error.issues) {
      const k = String(i.path[0] ?? '');
      if (k && !errores[k]) errores[k] = i.message;
    }
    return { ok: false, mensaje: 'Revisa los campos marcados.', errores };
  }
  const ubic = await args.fuente.ubicacion(fila.country_code, d.data.shipping_region_id, d.data.shipping_city_id);
  if (!ubic) return { ok: false, mensaje: 'Revisa los campos marcados.', errores: { shipping_city_id: 'La ciudad no pertenece al departamento elegido.' } };

  const r = await llamar(args.cliente, {
    order_id: args.orderId,
    actor: `admin:${args.actor}`,
    motivo: motivo.data,
    updated_at: args.versionLeida,
    direccion: {
      contact_first_name: d.data.contact_first_name,
      contact_last_name: d.data.contact_last_name,
      contact_phone_e164: d.data.contact_phone.e164,
      contact_email: d.data.contact_email,
      shipping_region_id: ubic.region_id,
      shipping_city_id: ubic.city_id,
      shipping_region_name: ubic.region_nombre,
      shipping_city_name: ubic.city_nombre,
      shipping_district: d.data.shipping_district,
      shipping_address1: d.data.shipping_address1,
      shipping_address2: d.data.shipping_address2,
      shipping_notes: d.data.shipping_notes,
    },
  });
  if (!r.ok) return { ok: false, mensaje: mensajeMotivoEdicion(r.motivo) };

  await auditarCambio({
    actor: args.actor,
    accion: 'pedido.direccion_editada',
    entidad: 'orders',
    entidadId: args.orderId,
    ip: args.ip,
    diff: { numero: fila.number, motivo: motivo.data, ciudad: ubic.city_nombre },
  });
  return {
    ok: true,
    mensaje: fila.status === 'error_transportadora' ? 'Dirección corregida. Ahora puedes reenviar el pedido a MasterShop.' : 'Dirección corregida.',
  };
}
