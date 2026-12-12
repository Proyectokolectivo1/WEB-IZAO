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

/** Valores del filtro por canal: los manuales y la tienda web. */
export const OPCIONES_CANAL = [{ valor: 'web', etiqueta: 'Tienda web' }, ...Object.entries(CANALES_VENTA).map(([valor, etiqueta]) => ({ valor, etiqueta }))];

type Sumas = { clave: string; pedidos: number; pagados: number; ventasBrutas: bigint; ingresosConfirmados: bigint };

/** Junta las filas por fuente en filas por canal, de mayor a menor venta. */
export function porCanal(fuentes: readonly Sumas[]): (Sumas & { canal: string })[] {
  const mapa = new Map<string, Sumas & { canal: string }>();
  for (const f of fuentes) {
    const etiqueta = etiquetaCanal(f.clave);
    const canal = OPCIONES_CANAL.find((o) => o.etiqueta === etiqueta)?.valor ?? 'web';
    const a = mapa.get(canal) ?? { clave: etiqueta, canal, pedidos: 0, pagados: 0, ventasBrutas: 0n, ingresosConfirmados: 0n };
    a.pedidos += f.pedidos;
    a.pagados += f.pagados;
    a.ventasBrutas += f.ventasBrutas;
    a.ingresosConfirmados += f.ingresosConfirmados;
    mapa.set(canal, a);
  }
  return [...mapa.values()].sort((a, b) => (a.ventasBrutas === b.ventasBrutas ? b.pedidos - a.pedidos : a.ventasBrutas > b.ventasBrutas ? -1 : 1));
}
