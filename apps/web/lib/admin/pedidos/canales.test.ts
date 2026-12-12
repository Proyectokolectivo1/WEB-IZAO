import { describe, expect, it } from 'vitest';
import { etiquetaCanal } from './canales';

describe('etiquetaCanal', () => {
  it('muestra el canal de una venta manual y «Tienda web» en el resto', () => {
    expect(etiquetaCanal('whatsapp / venta manual')).toBe('WhatsApp');
    expect(etiquetaCanal('tienda_fisica / venta manual')).toBe('Tienda física');
    expect(etiquetaCanal('instagram / cpc')).toBe('Tienda web');
    expect(etiquetaCanal(null)).toBe('Tienda web');
  });
});
