/** Canales de una venta registrada a mano (D-067). Compartido por el servidor y el formulario. */
export const CANALES_VENTA = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  tienda_fisica: 'Tienda física',
  llamada: 'Llamada',
  otro: 'Otro',
} as const;

export type CanalVenta = keyof typeof CANALES_VENTA;
export const esCanalVenta = (v: string): v is CanalVenta => Object.hasOwn(CANALES_VENTA, v);

/** Medio con el que se guarda la atribución: `orders.sale_source` queda como «whatsapp / venta manual». */
export const MEDIO_VENTA_MANUAL = 'venta manual';

/** Texto de la columna «Canal» a partir de `orders.sale_source`. */
export function etiquetaCanal(fuente: string | null | undefined): string {
  const [origen = '', medio] = (fuente ?? '').split(' / ');
  if (medio === MEDIO_VENTA_MANUAL && esCanalVenta(origen)) return CANALES_VENTA[origen];
  return 'Tienda web';
}
