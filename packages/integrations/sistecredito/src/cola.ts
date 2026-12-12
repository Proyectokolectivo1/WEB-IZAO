/** Contrato BullMQ entre el webhook de Sistecrédito (`apps/web`) y el worker. Misma cola `pagos` que Wompi. */
export const JOB_SISTECREDITO = 'sistecredito.transaccion';

export interface DatosJobSistecredito {
  event_id: string;
  transaction_id: string;
}

/** BullMQ no admite `:` en ids personalizados; el id deduplica reentregas del mismo evento. */
export function jobIdSistecredito(eventId: string): string {
  return `sistecredito.${eventId.replace(/[^A-Za-z0-9._-]/g, '_')}`;
}
