/**
 * Edición de un pedido desde el panel (D-070), parte pura: recalcula productos y totales con el motor de precios
 * (regla 2) y valida la dirección. La escritura atómica (stock incluido) la hace `editar_pedido_panel` en la base.
 */
import { z } from 'zod';
import type { CountryCode } from '@izao/core/money';
import { calcularPrecios, type PricingDiscountCode, type PricingItem } from '@izao/core/pricing';
import { phoneSchemaFor, personNameSchema } from '@izao/core/schemas';
import type { ConfigPais, VarianteCheckout } from '@/lib/checkout/fuente';

/** Estados en los que el pedido todavía no está en la transportadora y se puede corregir. */
export const ESTADOS_EDITABLES = ['esperando_abono', 'pendiente_manual', 'error_transportadora'] as const;
/** Productos: solo contra entrega y solo en estos estados (el pago en línea ya cobró un monto fijo). */
export const ESTADOS_PRODUCTOS_EDITABLES = ['esperando_abono', 'error_transportadora'] as const;

export const MAX_CANTIDAD_LINEA = 20;
export const MAX_LINEAS = 30;

export interface PedidoParaEditar {
  status: string;
  payment_method: string;
  country_code: CountryCode;
  cod_deposit_amount: bigint;
  created_at: Date;
  discount_code_text: string | null;
}

export function puedeEditarDireccion(p: Pick<PedidoParaEditar, 'status'>): boolean {
  return (ESTADOS_EDITABLES as readonly string[]).includes(p.status);
}

export function puedeEditarProductos(p: Pick<PedidoParaEditar, 'status' | 'payment_method'>): boolean {
  return p.payment_method === 'cod' && (ESTADOS_PRODUCTOS_EDITABLES as readonly string[]).includes(p.status);
}

export const lineasEdicionSchema = z
  .array(
    z.object({
      variant_id: z.guid({ message: 'Producto no válido.' }),
      cantidad: z.coerce.number().int('La cantidad debe ser un número entero.').min(1, 'La cantidad mínima es 1.').max(MAX_CANTIDAD_LINEA, `La cantidad máxima por producto es ${MAX_CANTIDAD_LINEA}.`),
    }),
  )
  .min(1, 'El pedido debe tener al menos un producto.')
  .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} productos distintos.`);

export type LineaEdicion = z.infer<typeof lineasEdicionSchema>[number];

export type FilaItemEdicion = Record<string, string | number | null>;

export interface TotalesEdicion {
  subtotal: string;
  discount_amount: string;
  total_customer: string;
  cod_deposit_amount: string;
  cod_collect_amount: string;
  product_cost_total: string;
}

export type ResultadoCalculo =
  | { ok: true; items: FilaItemEdicion[]; totales: TotalesEdicion; total: bigint; recaudo: bigint }
  | { ok: false; mensaje: string };

/** Une líneas repetidas de la misma variante (el formulario puede mandar dos filas iguales). */
function unir(lineas: readonly LineaEdicion[]): LineaEdicion[] {
  const m = new Map<string, number>();
  for (const l of lineas) m.set(l.variant_id, (m.get(l.variant_id) ?? 0) + l.cantidad);
  return [...m].map(([variant_id, cantidad]) => ({ variant_id, cantidad }));
}

/**
 * Recalcula el pedido con los precios vigentes del país y el mismo código de descuento (evaluado a la fecha del
 * pedido, sin contar su propio uso). El abono no cambia: lo nuevo se suma o se resta de lo que se cobra al entregar.
 * El stock lo valida la base.
 */
export function calcularEdicion(args: {
  pedido: PedidoParaEditar;
  lineas: readonly LineaEdicion[];
  variantes: ReadonlyMap<string, VarianteCheckout>;
  config: ConfigPais;
  codigo: PricingDiscountCode | null;
}): ResultadoCalculo {
  const { pedido, config } = args;
  if (!puedeEditarProductos(pedido)) {
    return { ok: false, mensaje: 'Solo se pueden cambiar los productos de un pedido contra entrega que aún no está en MasterShop.' };
  }
  const lineas = unir(args.lineas);
  if (lineas.some((l) => l.cantidad > MAX_CANTIDAD_LINEA)) {
    return { ok: false, mensaje: `La cantidad máxima por producto es ${MAX_CANTIDAD_LINEA}.` };
  }
  if (pedido.discount_code_text && !args.codigo) {
    return { ok: false, mensaje: `El código ${pedido.discount_code_text} ya no existe: no se puede recalcular el descuento.` };
  }

  const items: PricingItem[] = [];
  for (const l of lineas) {
    const v = args.variantes.get(l.variant_id);
    if (!v || !v.vendible || v.precio === null) {
      return { ok: false, mensaje: `${v?.nombre ?? 'Un producto'} no está disponible para la venta en este país.` };
    }
    items.push({ variant_id: v.variant_id, product_id: v.product_id, quantity: l.cantidad, unit_price: v.precio, compare_at: v.tachado, category_ids: v.category_ids });
  }

  // La contra entrega ya existe: se calcula sin el interruptor ni los mínimos del checkout (se revisan abajo).
  const r = calcularPrecios({
    items,
    countrySettings: { ...config.ajustes, cod_enabled: true, cod_deposit_required: false, cod_min_collect_amount: 0n },
    paymentMethod: 'cod',
    paymentMethodSettings: [{ method: 'cod', is_enabled: true, sort_order: 0 }],
    // Su propio uso ya está contado: se descuenta para no rechazarlo por el tope que él mismo ocupa.
    discountCode: args.codigo ? { ...args.codigo, usage_count: Math.max(0, args.codigo.usage_count - 1), customer_usage_count: 0 } : null,
    now: pedido.created_at,
  });
  const dc = r.discount_code;
  if (dc && dc.status === 'rejected') {
    return { ok: false, mensaje: `El código ${dc.code} ya no aplica con estos productos. Ajusta los productos o cancela el pedido.` };
  }
  if (!r.payment_method_available) {
    return { ok: false, mensaje: 'No se pudo recalcular el pedido con estos productos.' };
  }

  const abono = pedido.cod_deposit_amount;
  const recaudo = r.total_customer - abono;
  if (recaudo <= 0n) {
    return { ok: false, mensaje: 'El nuevo total no alcanza a cubrir el abono ya registrado: el valor a cobrar al entregar debe ser mayor que cero.' };
  }
  if (recaudo < config.ajustes.cod_min_collect_amount) {
    return { ok: false, mensaje: 'El valor a cobrar al entregar queda por debajo del recaudo mínimo del país.' };
  }

  const porVariante = new Map(r.lines.map((l) => [l.variant_id, l]));
  let costo = 0n;
  const filas: FilaItemEdicion[] = lineas.map((l) => {
    const v = args.variantes.get(l.variant_id)!;
    const pl = porVariante.get(l.variant_id)!;
    costo += (v.costo ?? 0n) * BigInt(pl.quantity);
    return {
      product_id: v.product_id,
      variant_id: v.variant_id,
      sku: v.sku,
      name_snapshot: v.nombre,
      variant_label: v.etiqueta,
      quantity: pl.quantity,
      unit_price: pl.unit_price.toString(),
      unit_compare_at: v.tachado === null ? null : v.tachado.toString(),
      unit_cost: v.costo === null ? null : v.costo.toString(),
      line_discount: pl.line_discount.toString(),
      weight_kg: v.peso_kg,
      mastershop_product_id: v.mastershop_product_id,
      mastershop_variant_id: v.mastershop_variant_id,
    };
  });

  return {
    ok: true,
    items: filas,
    total: r.total_customer,
    recaudo,
    totales: {
      subtotal: r.subtotal.toString(),
      discount_amount: r.discount.toString(),
      total_customer: r.total_customer.toString(),
      cod_deposit_amount: abono.toString(),
      cod_collect_amount: recaudo.toString(),
      product_cost_total: costo.toString(),
    },
  };
}

// ── Dirección y contacto ─────────────────────────────────────────────────────────────────────────

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres.`)
    .transform((v) => (v === '' ? null : v));

export function esquemaDireccion(pais: CountryCode) {
  return z.object({
    contact_first_name: personNameSchema,
    contact_last_name: z.string().trim().max(80, 'Máximo 80 caracteres.'),
    contact_phone: phoneSchemaFor(pais),
    contact_email: z
      .string()
      .trim()
      .max(160)
      .transform((v) => (v === '' ? null : v.toLowerCase()))
      .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Correo no válido.'),
    shipping_region_id: z.guid({ message: 'Elige el departamento.' }),
    shipping_city_id: z.guid({ message: 'Elige la ciudad.' }),
    shipping_district: textoOpcional(120),
    shipping_address1: z.string().trim().min(5, 'Escribe la dirección completa.').max(200, 'Máximo 200 caracteres.'),
    shipping_address2: textoOpcional(200),
    shipping_notes: textoOpcional(300),
  });
}

export type DireccionEdicion = z.infer<ReturnType<typeof esquemaDireccion>>;

/** Texto para el admin de cada motivo de `editar_pedido_panel`. */
export function mensajeMotivoEdicion(motivo: string | undefined): string {
  switch (motivo) {
    case 'pedido_modificado':
      return 'El pedido cambió mientras lo editabas. Recarga la página y vuelve a intentarlo.';
    case 'estado_no_editable':
    case 'productos_no_editables':
      return 'Este pedido ya no se puede editar en su estado actual.';
    case 'ya_en_transportadora':
      return 'El pedido ya existe en MasterShop: cancélalo allá (o desde aquí) antes de cambiarlo.';
    case 'sin_stock':
      return 'No hay existencias suficientes de alguno de los productos.';
    case 'stock_no_editable':
      return 'El stock de este pedido ya se liberó; no se pueden cambiar sus productos.';
    case 'totales_inconsistentes':
    case 'abono_cambiado':
      return 'Los totales no cuadran. Recarga la página y vuelve a intentarlo.';
    case 'pedido_inexistente':
      return 'Ese pedido ya no existe.';
    default:
      return 'No se pudo guardar el cambio. Revisa los datos e inténtalo de nuevo.';
  }
}
