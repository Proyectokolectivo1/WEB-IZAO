/** Estados de la pasarela (G-ALI-08, G-SCL-21) → estado de pago de la tienda. Uno desconocido no se interpreta. */
import type { PaymentStatus } from '@izao/core/contracts';

export const ESTADOS_SISTECREDITO = [
  'Started',
  'PendingForPaymentMethod',
  'Pending',
  'Approved',
  'Rejected',
  'Cancelled',
  'Expired',
  'Abandoned',
  'Failed',
] as const;
export type EstadoSistecredito = (typeof ESTADOS_SISTECREDITO)[number];

const MAPA: Readonly<Record<EstadoSistecredito, PaymentStatus>> = Object.freeze({
  Started: 'pending',
  PendingForPaymentMethod: 'pending',
  Pending: 'pending',
  Approved: 'approved',
  Rejected: 'declined',
  Cancelled: 'voided',
  Expired: 'expired',
  Abandoned: 'expired',
  Failed: 'error',
});

export function estadoPagoSistecredito(e: EstadoSistecredito): PaymentStatus {
  return MAPA[e];
}
