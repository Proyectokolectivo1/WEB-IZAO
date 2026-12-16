/** Color de la pastilla de cada estado en la lista de pedidos. */
const TONOS: Record<string, readonly string[]> = {
  espera: ['pendiente_pago', 'esperando_abono', 'pendiente_manual'],
  proceso: ['pagado', 'abono_pagado', 'despacho_interno', 'enviado_transportadora', 'en_preparacion'],
  camino: ['en_transito'],
  logrado: ['entregado'],
  alerta: ['cancelado', 'devuelto', 'pago_rechazado', 'error_transportadora', 'reclamacion', 'requiere_reembolso'],
};

export function tonoEstado(estado: string): string {
  return Object.entries(TONOS).find(([, lista]) => lista.includes(estado))?.[0] ?? 'neutro';
}
