import { describe, expect, it } from 'vitest';
import { etiquetaCanal, porCanal } from './canales';

describe('etiquetaCanal', () => {
  it('muestra el canal de una venta manual y «Tienda web» en el resto', () => {
    expect(etiquetaCanal('whatsapp / venta manual')).toBe('WhatsApp');
    expect(etiquetaCanal('tienda_fisica / venta manual')).toBe('Tienda física');
    expect(etiquetaCanal('instagram / cpc')).toBe('Tienda web');
    expect(etiquetaCanal(null)).toBe('Tienda web');
  });
});

describe('porCanal', () => {
  it('junta las fuentes de la tienda web y separa los canales manuales', () => {
    const fila = (clave: string, v: bigint) => ({ clave, pedidos: 1, pagados: 1, ventasBrutas: v, ingresosConfirmados: v });
    const r = porCanal([fila('Directo o sin fuente', 10n), fila('meta / cpc', 20n), fila('whatsapp / venta manual', 50n)]);
    expect(r.map((x) => [x.clave, x.pedidos, x.ventasBrutas])).toEqual([['WhatsApp', 1, 50n], ['Tienda web', 2, 30n]]);
  });
});
