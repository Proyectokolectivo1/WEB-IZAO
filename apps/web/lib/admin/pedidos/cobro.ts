/**
 * Reglas puras de contra entrega cerrada por WhatsApp (D-064): cuándo se puede reenviar el mensaje, cómo se lee el
 * abono que escribe el asesor y los estados de gestión. Sin servidor ni navegador.
 */
import { fromMajorString, type CurrencyCode } from '@izao/core/money';

/** Tiempo mínimo entre dos solicitudes de reenvío del mismo pedido. */
export const ESPERA_REENVIO_SEGUNDOS = 60;

export type PedidoCobro = { payment_method: string; status: string };

export type EstadoCobro = {
  /** El pedido es contra entrega y sigue por confirmar. */
  aplica: boolean;
  /** Explicación para la persona cuando no aplica. */
  motivo: string | null;
};

export function evaluarCobro(p: PedidoCobro): EstadoCobro {
  let motivo: string | null = null;
  if (p.payment_method !== 'cod') motivo = 'Este pedido no es contra entrega.';
  else if (p.status !== 'esperando_abono') motivo = 'El pedido ya fue confirmado o cerrado.';
  return { aplica: motivo === null, motivo };
}

export const GESTIONES_WHATSAPP = ['sin_atender', 'en_gestion', 'sin_respuesta'] as const;
export type GestionWhatsapp = (typeof GESTIONES_WHATSAPP)[number];
export const ETIQUETA_GESTION: Record<GestionWhatsapp, string> = {
  sin_atender: 'Sin atender',
  en_gestion: 'En gestión',
  sin_respuesta: 'Sin respuesta',
};

/**
 * Abono escrito por el asesor, a unidad menor. Pesos: `20000`, `20.000` o `$ 20.000`. Dólares: `5`, `5.50` o `5,50`.
 * `null` si no es un monto válido (nunca se adivina).
 */
export function leerAbono(texto: string, moneda: CurrencyCode): bigint | null {
  let t = texto.replace(/[\s$]/g, '');
  if (moneda === 'COP') {
    if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
    if (!/^\d{1,12}$/.test(t)) return null;
  } else {
    t = t.replace(',', '.');
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  }
  return fromMajorString(t, moneda).amount;
}

export type ResultadoEncolado = 'encolado';

export const MENSAJE_ENCOLADO: Record<ResultadoEncolado, string> = {
  encolado: 'Listo: el mensaje quedó en cola y se enviará en unos segundos.',
};
