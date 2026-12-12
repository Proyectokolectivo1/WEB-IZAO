/**
 * Reglas de negocio del pedido financiado con Sistecrédito (§11.2, §12.4), independientes del formato de la API.
 * Puro: no calcula dinero, solo comprueba lo que el servidor ya fijó con `@izao/core/pricing`
 * (`total_customer = subtotal + recargo`, sin códigos de descuento) y devuelve el monto a financiar.
 * El cuerpo de la petición a la pasarela lo arma `construirTransaccionSistecredito` (abajo, D-066).
 */
import { toSafeNumber, type CountryCode, type CurrencyCode } from '@izao/core/money';

export interface ItemSistecredito {
  sku: string;
  quantity: number;
  unit_price: bigint;
  line_discount: bigint;
}

export interface PedidoSistecredito {
  number: string;
  country_code: CountryCode;
  currency_code: CurrencyCode;
  subtotal: bigint;
  discount_amount: bigint;
  financing_surcharge_amount: bigint;
  total_customer: bigint;
  items: ItemSistecredito[];
}

export type MotivoPedidoInvalido = 'moneda' | 'descuento' | 'totales';

export type ResultadoPedidoSistecredito =
  | { ok: true; montoFinanciado: bigint }
  | { ok: false; motivo: MotivoPedidoInvalido };

export function validarPedidoSistecredito(p: PedidoSistecredito): ResultadoPedidoSistecredito {
  if (p.country_code !== 'CO' || p.currency_code !== 'COP') return { ok: false, motivo: 'moneda' };
  if (p.discount_amount !== 0n || p.items.some((i) => i.line_discount !== 0n)) return { ok: false, motivo: 'descuento' };
  if (p.items.length === 0 || p.items.some((i) => !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.unit_price < 0n)) {
    return { ok: false, motivo: 'totales' };
  }
  const sumaItems = p.items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
  if (
    sumaItems !== p.subtotal ||
    p.financing_surcharge_amount < 0n ||
    p.subtotal + p.financing_surcharge_amount !== p.total_customer ||
    p.total_customer <= 0n
  ) {
    return { ok: false, motivo: 'totales' };
  }
  return { ok: true, montoFinanciado: p.total_customer };
}

/** Tipos de documento de la tienda que la pasarela admite (G-ALI-12: `TI`, `CC`, `TIE`, `NIT`). */
export const DOCUMENTOS_SISTECREDITO = ['CC', 'TI', 'NIT'] as const;

const DOCUMENTO = /^[A-Za-z0-9]{3,20}$/;

export interface ProblemaClienteSistecredito {
  path: 'document.type' | 'document.number';
  message: string;
}

export function problemasClienteSistecredito(c: {
  document_type: string | null;
  document_number: string | null;
}): ProblemaClienteSistecredito[] {
  if (!(DOCUMENTOS_SISTECREDITO as readonly string[]).includes(c.document_type ?? '')) {
    return [{ path: 'document.type', message: 'Sistecrédito acepta cédula de ciudadanía, tarjeta de identidad o NIT.' }];
  }
  if (!DOCUMENTO.test(c.document_number?.trim() ?? '')) {
    return [{ path: 'document.number', message: 'Número de documento inválido.' }];
  }
  return [];
}

/**
 * `invoice` del intento `n` del pedido: solo letras y números (la pasarela rechaza caracteres no permitidos,
 * error 711) y distinto por intento (error 738). `IZ-CO-000123`, 2 → `IZCO000123S2`.
 */
export function referenciaSistecredito(numero: string, n: number): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Intento inválido.');
  const base = numero.replace(/[^A-Za-z0-9]/g, '');
  if (base === '' || base.length > 30) throw new RangeError('Número de pedido inválido.');
  return `${base}S${n}`;
}

export interface TransaccionNuevaSistecredito {
  invoice: string;
  description: string;
  paymentMethod: { paymentMethodId: 2 };
  currency: 'COP';
  value: number;
  urlResponse: string;
  urlConfirmation: string;
  methodConfirmation: 'POST';
  client: { docType: string; document: string };
  /** La pasarela lo devuelve intacto solo al webhook (G-ALI-12). */
  extraData: { Authentication: string };
}

export type ResultadoTransaccionSistecredito =
  | { ok: true; cuerpo: TransaccionNuevaSistecredito }
  | { ok: false; motivo: MotivoPedidoInvalido | 'documento' };

export function construirTransaccionSistecredito(
  p: PedidoSistecredito & { document_type: string | null; document_number: string | null },
  o: { referencia: string; urlRetorno: string; urlConfirmacion: string; autenticacion: string },
): ResultadoTransaccionSistecredito {
  const v = validarPedidoSistecredito(p);
  if (!v.ok) return v;
  if (problemasClienteSistecredito(p).length > 0) return { ok: false, motivo: 'documento' };
  for (const url of [o.urlRetorno, o.urlConfirmacion]) {
    if (!url.startsWith('https://')) throw new RangeError('Las URL de Sistecrédito deben ser https.');
  }
  return {
    ok: true,
    cuerpo: {
      invoice: o.referencia,
      description: `Pedido ${p.number.replace(/[^A-Za-z0-9]/g, '')}`,
      paymentMethod: { paymentMethodId: 2 },
      currency: 'COP',
      value: toSafeNumber(v.montoFinanciado),
      urlResponse: o.urlRetorno,
      urlConfirmation: o.urlConfirmacion,
      methodConfirmation: 'POST',
      client: { docType: p.document_type as string, document: (p.document_number as string).trim() },
      extraData: { Authentication: o.autenticacion },
    },
  };
}
