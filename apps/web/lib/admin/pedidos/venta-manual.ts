import 'server-only';
/**
 * Venta registrada a mano desde el panel (D-067). Usa el mismo camino de la tienda (`crearPedidoCheckout`: precios,
 * descuentos y stock los calcula el servidor) y luego el mismo cierre del panel, que la envía a MasterShop:
 * contra entrega → «Confirmar contra entrega» (D-064); ya pagada → «Marcar como pagado».
 */
import { z } from 'zod';
import type { CountryCode } from '@izao/core/money';
import { reintentarEnvioMasterShop } from '@/app/api/webhooks/mastershop/cola';
import { auditarCambio } from '@/lib/admin/auditoria';
import { crearPedidoCheckout, type ErrorCheckout } from '@/lib/checkout/crear-pedido';
import type { FuenteCheckout } from '@/lib/checkout/fuente';
import { fuenteSupabase } from '@/lib/checkout/fuente-supabase';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';
import { confirmarAbonoBd, marcarPagadoBd } from './acciones-servidor';
import { esCanalVenta, MEDIO_VENTA_MANUAL, CANALES_VENTA } from './canales';
import { confirmarStockPedido } from './externos-servidor';

export const ventaSchema = z.object({
  clave: z.uuid(),
  pais: z.enum(['CO', 'EC']),
  canal: z.string().refine(esCanalVenta, 'Elige el canal de venta.'),
  cobro: z.enum(['contra_entrega', 'pagado']),
  items: z.array(z.object({ variant_id: z.uuid(), quantity: z.number().int().min(1).max(99) })).min(1, 'Agrega al menos un producto.').max(30),
  nombre: z.string().trim(),
  apellido: z.string().trim(),
  celular: z.string().trim(),
  correo: z.string().trim(),
  tipoDocumento: z.string(),
  documento: z.string().trim(),
  regionId: z.string(),
  ciudadId: z.string(),
  barrio: z.string().trim(),
  direccion: z.string().trim(),
  notas: z.string().trim(),
  abono: z.string().trim(),
  referencia: z.string().trim().max(200),
  codigo: z.string().trim(),
});
export type EntradaVenta = z.input<typeof ventaSchema>;
export type ResultadoVenta = { ok: true; orderId: string; mensaje: string } | { ok: false; mensaje: string };

const CAMPOS: Record<string, string> = {
  'contact.first_name': 'Nombre',
  'contact.last_name': 'Apellido',
  'contact.phone': 'Celular',
  'contact.email': 'Correo',
  'document.type': 'Tipo de documento',
  'document.number': 'Documento',
  'shipping.region_id': 'Departamento',
  'shipping.city_id': 'Ciudad',
  'shipping.address1': 'Dirección',
};

function mensajeError(e: ErrorCheckout): string {
  if (e.error === 'INVALID_INPUT') return (e.issues ?? []).slice(0, 4).map((i) => `${CAMPOS[i.path] ?? i.path}: ${i.message}`).join(' · ') || 'Revisa los datos.';
  if (e.error === 'STOCK_CHANGED') return 'No hay existencias suficientes de uno de los productos.';
  if (e.error === 'CODE_REJECTED') return 'El código de descuento no aplica a este pedido.';
  if (e.error === 'SHIPPING_LOCATION_INVALID') return 'Elige el departamento y la ciudad.';
  if (e.error === 'METHOD_UNAVAILABLE') return 'Contra entrega no está disponible para este pedido.';
  return 'No se pudo crear el pedido. Inténtalo de nuevo.';
}

/** El panel puede registrar estos dos métodos aunque la tienda no los ofrezca. */
function fuenteDelPanel(metodo: 'cod' | 'manual'): FuenteCheckout {
  return {
    ...fuenteSupabase,
    async configPais(pais: CountryCode) {
      const c = await fuenteSupabase.configPais(pais);
      if (!c) return null;
      // `manual` no tiene ajuste propio: el esquema lo admite cuando no hay otro método activo.
      const metodos = c.metodos.map((m) => ({ ...m, is_enabled: m.method === metodo }));
      return { ...c, metodos };
    },
  };
}

export async function crearVentaManual(args: { entrada: EntradaVenta; actor: string; ip: string | null }): Promise<ResultadoVenta> {
  const p = ventaSchema.safeParse(args.entrada);
  if (!p.success) return { ok: false, mensaje: p.error.issues[0]?.message ?? 'Revisa los datos.' };
  const v = p.data;
  const { actor, ip } = args;
  const cliente = crearClienteServicio();
  const metodo = v.cobro === 'contra_entrega' ? 'cod' : 'manual';
  const fuente = fuenteDelPanel(metodo);
  const politica = await fuente.versionPoliticaDatos(v.pais);

  const r = await crearPedidoCheckout(
    fuente,
    {
      country_code: v.pais,
      idempotency_key: v.clave,
      items: v.items,
      contact: { first_name: v.nombre, last_name: v.apellido, phone: v.celular, email: v.correo || null },
      document: { type: v.tipoDocumento, number: v.documento },
      shipping: { region_id: v.regionId, city_id: v.ciudadId, district: v.barrio || null, address1: v.direccion, address2: null, notes: v.notas || null },
      payment_method: metodo,
      discount_code: v.codigo || null,
      consents: { terms_and_data: true, whatsapp: true },
      data_policy_version: politica ?? '',
    },
    new Date(),
  );
  if (!r.ok) return { ok: false, mensaje: mensajeError(r.cuerpo) };
  const orderId = r.order_id;

  // Canal de venta: va en la atribución, de donde sale `orders.sale_source`.
  const { error } = await cliente.from('orders').update({ utm: { utm_source: v.canal, utm_medium: MEDIO_VENTA_MANUAL } }).eq('id', orderId);
  if (error) console.error('[panel] no se pudo guardar el canal de venta:', error.code ?? 'error');
  await auditarCambio({
    actor,
    accion: 'pedidos.venta_manual',
    entidad: 'orders',
    entidadId: orderId,
    diff: { numero: r.cuerpo.order.number, canal: CANALES_VENTA[v.canal as keyof typeof CANALES_VENTA], cobro: v.cobro },
    ip,
  });

  const ctx = { cliente, actor, ip, orderId, referencia: v.referencia || `Venta por ${v.canal}`, encolarEnvio: (id: string, estado: string) => reintentarEnvioMasterShop(id, estado) };
  const cierre =
    metodo === 'cod'
      ? await confirmarAbonoBd({ ...ctx, abono: v.abono || '0' })
      : await marcarPagadoBd({ ...ctx, confirmarStock: confirmarStockPedido });
  const numero = r.cuerpo.order.number;
  return {
    ok: true,
    orderId,
    mensaje: cierre.ok ? `Pedido ${numero} creado y enviado a MasterShop.` : `Pedido ${numero} creado, pero falta confirmarlo: ${cierre.mensaje ?? 'revísalo en su detalle'}`,
  };
}
