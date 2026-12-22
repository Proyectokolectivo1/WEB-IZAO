import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PedidoPublico } from '@/lib/store/checkout-datos';
import { TC } from '@/lib/store/textos-checkout';

// Piezas de cliente que no se prueban aquí (router de Next, píxel, Sistecrédito).
vi.mock('./RefrescarEstado', () => ({ RefrescarEstado: () => null }));
vi.mock('./BotonSistecredito', () => ({ BotonSistecredito: () => null }));
const compras = vi.hoisted(() => [] as { pagado: boolean; compra: { numero: string; total: string } }[]);
vi.mock('../analitica/EventosPixel', () => ({
  EventoCompra: (p: { pagado: boolean; compra: { numero: string; total: string } }) => {
    compras.push(p);
    return null;
  },
}));

import { ConfirmacionPedido } from './ConfirmacionPedido';

const PEDIDO: PedidoPublico = {
  numero: 'IZ-CO-000100',
  pais: 'co',
  estado: 'esperando_abono',
  metodo: 'cod',
  nombre: 'Andrea',
  region: 'Antioquia',
  ciudad: 'Medellín',
  direccion: 'Calle 10 # 20-30',
  lineas: [{ nombre: 'Aroma', presentacion: '100 ml', cantidad: 1, precio: '179900', descuento: '0', contentId: 'SKU-1' }],
  subtotal: '179900',
  descuento: '0',
  recargo: '0',
  recargoPct: null,
  total: '179900',
  abono: '0',
  recaudo: '179900',
  creado: '2026-12-20T15:00:00Z',
  pagado: null,
  enviado: null,
  entregado: null,
  cancelado: null,
  pagoPendiente: null,
  tokenAbono: null,
};

const pintar = (p: Partial<PedidoPublico> = {}, o: { codConAsesor?: boolean; whatsappAsesor?: string | null } = {}): string => {
  compras.length = 0;
  return renderToStaticMarkup(createElement(ConfirmacionPedido, { pedido: { ...PEDIDO, ...p }, whatsappAsesor: '573000000000', ...o }));
};

describe('contra entrega por confirmar (D-079)', () => {
  it('ofrece confirmar por WhatsApp con el número del pedido y el total', () => {
    const html = pintar();
    expect(html).toContain(TC.pedido.confirmarWhatsapp);
    expect(html).toContain(TC.pedido.confirmarTexto);
    const enlace = /https:\/\/wa\.me\/573000000000\?text=([^"&]+)/.exec(html);
    const mensaje = decodeURIComponent(enlace![1]!);
    expect(mensaje).toContain('confirmo mi pedido contra entrega IZ-CO-000100');
    expect(mensaje).toContain('179.900');
  });

  it('sin número de asesor conserva el texto de siempre y no muestra el botón', () => {
    const html = pintar({}, { whatsappAsesor: null });
    expect(html).not.toContain(TC.pedido.confirmarWhatsapp);
    expect(html).toContain(TC.pedido.textos.esperando_abono);
  });

  it('con la confirmación del asesor apagada (D-069) no pide confirmar', () => {
    const html = pintar({}, { codConAsesor: false });
    expect(html).not.toContain(TC.pedido.confirmarWhatsapp);
    expect(html).toContain(TC.pedido.codSinAbono.titulo);
  });

  it.each(['abono_pagado', 'cancelado', 'en_transito'])('en estado %s ya no pide confirmar', (estado) => {
    expect(pintar({ estado })).not.toContain(TC.pedido.confirmarWhatsapp);
  });
});

describe('Purchase de la página del pedido (D-075)', () => {
  it('la contra entrega vigente cuenta al hacerla; cancelada, no', () => {
    pintar();
    expect(compras[0]).toMatchObject({ pagado: true, compra: { numero: 'IZ-CO-000100', total: '179900' } });
    pintar({ estado: 'cancelado', cancelado: '2026-12-20T16:00:00Z' });
    expect(compras[0]!.pagado).toBe(false);
  });

  it('un pago en línea sin aprobar no cuenta; aprobado, sí', () => {
    pintar({ metodo: 'wompi', estado: 'pendiente_pago' });
    expect(compras[0]!.pagado).toBe(false);
    pintar({ metodo: 'wompi', estado: 'pagado', pagado: '2026-12-20T15:05:00Z' });
    expect(compras[0]!.pagado).toBe(true);
  });
});
