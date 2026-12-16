import { describe, expect, it } from 'vitest';
import type { PricingDiscountCode } from '@izao/core/pricing';
import type { ConfigPais, VarianteCheckout } from '@/lib/checkout/fuente';
import { calcularEdicion, esquemaDireccion, mensajeMotivoEdicion, puedeEditarDireccion, puedeEditarProductos, type PedidoParaEditar } from './edicion';

const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';

function variante(id: string, precio: bigint, extra: Partial<VarianteCheckout> = {}): VarianteCheckout {
  return {
    variant_id: id,
    product_id: `p-${id}`,
    sku: `SKU-${id.slice(0, 4)}`,
    nombre: `Perfume ${id.slice(0, 1)}`,
    etiqueta: '100 ml',
    category_ids: [],
    vendible: true,
    precio,
    tachado: null,
    costo: 50000n,
    disponible: 10,
    peso_kg: '0.5',
    mastershop_product_id: 1,
    mastershop_variant_id: 2,
    ...extra,
  };
}

const variantes = new Map([
  [V1, variante(V1, 179900n)],
  [V2, variante(V2, 169900n)],
]);

const config: ConfigPais = {
  ajustes: {
    country_code: 'CO',
    currency_code: 'COP',
    cod_enabled: false,
    cod_deposit_amount: 20000n,
    cod_deposit_required: true,
    cod_min_collect_amount: 0n,
    financing_surcharge_pct: {},
  },
  metodos: [],
};

const pedido: PedidoParaEditar = {
  status: 'esperando_abono',
  payment_method: 'cod',
  country_code: 'CO',
  cod_deposit_amount: 10000n,
  created_at: new Date('2026-12-10T12:00:00Z'),
  discount_code_text: null,
};

describe('edición de pedido (D-070)', () => {
  it('recalcula total y recaudo con el abono ya registrado (no el del país)', () => {
    const r = calcularEdicion({ pedido, lineas: [{ variant_id: V1, cantidad: 2 }, { variant_id: V2, cantidad: 1 }], variantes, config, codigo: null });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totales).toMatchObject({ subtotal: '529700', discount_amount: '0', total_customer: '529700', cod_deposit_amount: '10000', cod_collect_amount: '519700', product_cost_total: '150000' });
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ variant_id: V1, quantity: 2, unit_price: '179900', line_discount: '0' });
  });

  it('une líneas repetidas de la misma variante', () => {
    const r = calcularEdicion({ pedido, lineas: [{ variant_id: V1, cantidad: 1 }, { variant_id: V1, cantidad: 2 }], variantes, config, codigo: null });
    expect(r.ok && r.items).toEqual([expect.objectContaining({ variant_id: V1, quantity: 3 })]);
  });

  it('rechaza un producto que ya no se vende en el país', () => {
    const m = new Map([[V1, variante(V1, 179900n, { vendible: false })]]);
    const r = calcularEdicion({ pedido, lineas: [{ variant_id: V1, cantidad: 1 }], variantes: m, config, codigo: null });
    expect(r).toMatchObject({ ok: false });
  });

  it('rechaza si el recaudo no queda por encima de cero', () => {
    const barato = new Map([[V1, variante(V1, 9000n)]]);
    const r = calcularEdicion({ pedido, lineas: [{ variant_id: V1, cantidad: 1 }], variantes: barato, config, codigo: null });
    expect(r).toMatchObject({ ok: false });
  });

  it('no edita productos de pedidos pagados en línea ni fuera de los estados permitidos', () => {
    expect(puedeEditarProductos({ status: 'esperando_abono', payment_method: 'wompi' })).toBe(false);
    expect(puedeEditarProductos({ status: 'pendiente_manual', payment_method: 'cod' })).toBe(false);
    expect(puedeEditarProductos({ status: 'error_transportadora', payment_method: 'cod' })).toBe(true);
    expect(puedeEditarDireccion({ status: 'pendiente_manual' })).toBe(true);
    expect(puedeEditarDireccion({ status: 'enviado_transportadora' })).toBe(false);
    const r = calcularEdicion({ pedido: { ...pedido, payment_method: 'wompi' }, lineas: [{ variant_id: V1, cantidad: 1 }], variantes, config, codigo: null });
    expect(r.ok).toBe(false);
  });

  it('aplica el mismo código a la fecha del pedido y sin contar su propio uso', () => {
    const codigo: PricingDiscountCode = {
      id: 'c1',
      code: 'IZA10',
      country_code: 'CO',
      type: 'percent',
      value: 10n,
      max_discount_amount: null,
      min_subtotal: 0n,
      starts_at: null,
      ends_at: new Date('2026-12-11T00:00:00Z'),
      is_active: true,
      applies_to: 'all',
      target_ids: [],
      exclude_ids: [],
      applies_to_sale_items: true,
      usage_limit_total: 1,
      usage_count: 1,
      usage_limit_per_customer: 1,
      customer_usage_count: null,
    };
    const r = calcularEdicion({ pedido: { ...pedido, discount_code_text: 'IZA10' }, lineas: [{ variant_id: V1, cantidad: 1 }], variantes, config, codigo });
    expect(r.ok && r.totales).toMatchObject({ subtotal: '179900', discount_amount: '17990', total_customer: '161910', cod_collect_amount: '151910' });
  });

  it('si el código ya no existe no recalcula', () => {
    const r = calcularEdicion({ pedido: { ...pedido, discount_code_text: 'VIEJO' }, lineas: [{ variant_id: V1, cantidad: 1 }], variantes, config, codigo: null });
    expect(r).toMatchObject({ ok: false });
  });

  it('valida la dirección y normaliza el celular', () => {
    const base = {
      contact_first_name: 'Ana',
      contact_last_name: 'Gómez',
      contact_phone: '316 179 1082',
      contact_email: '',
      shipping_region_id: V1,
      shipping_city_id: V2,
      shipping_district: '',
      shipping_address1: 'Calle 10 # 20-30',
      shipping_address2: '',
      shipping_notes: '',
    };
    const ok = esquemaDireccion('CO').safeParse(base);
    expect(ok.success && ok.data.contact_phone.e164).toBe('+573161791082');
    expect(ok.success && ok.data.contact_email).toBeNull();
    expect(esquemaDireccion('CO').safeParse({ ...base, shipping_address1: 'x' }).success).toBe(false);
    expect(esquemaDireccion('CO').safeParse({ ...base, contact_phone: '123' }).success).toBe(false);
  });

  it('traduce los motivos de la base', () => {
    expect(mensajeMotivoEdicion('sin_stock')).toMatch(/existencias/);
    expect(mensajeMotivoEdicion('desconocido')).toMatch(/No se pudo/);
  });
});
