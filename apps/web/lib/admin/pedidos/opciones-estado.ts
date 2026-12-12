/** Qué cambios de estado ofrece la lista para un pedido. El servidor vuelve a validar cada uno. */
import { destinosCorreccion, isOrderStatus, puedeTransicionar } from '@izao/core/order-state';
import { ETIQUETA_ESTADO_PEDIDO } from './etiquetas';

export type OpcionEstado = { valor: string; etiqueta: string; campo: string | null; aviso: string };

export function opcionesEstado(
  pedido: { status: string; payment_method: string; confirmado: boolean },
  permisos: { corregir: boolean; confirmar: boolean; marcarPagado: boolean; cancelar: boolean },
): OpcionEstado[] {
  const { status, payment_method, confirmado } = pedido;
  const salida: OpcionEstado[] = [];
  if (permisos.confirmar && payment_method === 'cod' && status === 'esperando_abono') {
    salida.push(
      { valor: 'confirmar_abono', etiqueta: 'Abonado (despachar)', campo: 'Valor abonado', aviso: 'Registra el abono y lo envía a MasterShop.' },
      { valor: 'confirmar_sin_abono', etiqueta: 'Confirmado sin abono (despachar)', campo: null, aviso: 'Se cobra todo al entregar. Se envía a MasterShop.' },
    );
  }
  if (permisos.marcarPagado && status === 'pendiente_manual') {
    salida.push({ valor: 'marcar_pagado', etiqueta: 'Pagado', campo: 'Referencia del pago', aviso: 'Se envía a MasterShop.' });
  }
  if (permisos.corregir) {
    for (const valor of destinosCorreccion({ status, contraEntrega: payment_method === 'cod', confirmado })) {
      salida.push({ valor, etiqueta: ETIQUETA_ESTADO_PEDIDO[valor] ?? valor, campo: 'Motivo', aviso: 'Solo cambia el estado en la web, no en MasterShop.' });
    }
  }
  if (permisos.cancelar && isOrderStatus(status) && puedeTransicionar(status, 'cancelado')) {
    salida.push({ valor: 'cancelar', etiqueta: 'Cancelado', campo: 'Motivo', aviso: 'Cancela el pedido; también en MasterShop si aún se puede.' });
  }
  return salida;
}
