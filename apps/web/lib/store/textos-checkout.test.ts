import { describe, expect, it } from 'vitest';
import { TC, textoBotonPago } from './textos-checkout';

describe('textoBotonPago con contra entrega (D-069)', () => {
  it('usa el texto del panel; si no hay, el de por defecto según haya abono', () => {
    expect(textoBotonPago('cod', { conAbono: true, texto: null })).toBe(TC.checkout.boton.cod);
    expect(textoBotonPago('cod', { conAbono: false, texto: null })).toBe(TC.checkout.boton.codSinAbono);
    expect(textoBotonPago('cod', { conAbono: false, texto: 'Pedir y pagar al recibir' })).toBe('Pedir y pagar al recibir');
  });

  it('los demás métodos no cambian', () => {
    expect(textoBotonPago('wompi', { conAbono: false, texto: 'X' })).toBe(TC.checkout.boton.wompi);
    expect(textoBotonPago(null)).toBe(TC.checkout.boton.generico);
  });
});
