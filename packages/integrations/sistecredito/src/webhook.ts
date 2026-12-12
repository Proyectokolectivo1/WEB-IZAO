/**
 * Notificación a `urlConfirmation` (G-ALI-12 §5.2). La pasarela no firma el cuerpo: la tienda envía en
 * `extraData.Authentication` un HMAC-SHA256 del `invoice` (llave: application token), que solo vuelve en el
 * webhook, y aquí se compara en tiempo constante. El estado del cuerpo nunca se usa para cambiar el pedido: el
 * job lo consulta en la pasarela (contraste antifraude).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { VerifiedEvent } from '@izao/core/contracts';
import { ESTADOS_SISTECREDITO } from './estado';

export function autenticacionSistecredito(applicationToken: string, invoice: string): string {
  return createHmac('sha256', applicationToken).update(`izao.${invoice}`, 'utf8').digest('base64url');
}

const notificacionSchema = z.object({
  _id: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  invoice: z.string().regex(/^[A-Za-z0-9]{1,40}$/),
  transactionStatus: z.enum(ESTADOS_SISTECREDITO),
  extraData: z.object({ Authentication: z.string().max(200).optional() }).nullish(),
});

export type ResultadoWebhookSistecredito =
  | { ok: true; evento: VerifiedEvent; transactionId: string }
  | { ok: false; motivo: 'autenticacion' | 'cuerpo' };

export function verificarWebhookSistecredito(
  crudo: Uint8Array,
  claves: { applicationToken: string },
): ResultadoWebhookSistecredito {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(crudo));
  } catch {
    return { ok: false, motivo: 'cuerpo' };
  }
  const p = notificacionSchema.safeParse(json);
  if (!p.success) return { ok: false, motivo: 'cuerpo' };
  const { _id, invoice, transactionStatus, extraData } = p.data;
  const esperado = Buffer.from(autenticacionSistecredito(claves.applicationToken, invoice));
  const recibido = Buffer.from(extraData?.Authentication ?? '');
  if (!claves.applicationToken || recibido.length !== esperado.length || !timingSafeEqual(recibido, esperado)) {
    return { ok: false, motivo: 'autenticacion' };
  }
  return {
    ok: true,
    transactionId: _id,
    evento: {
      provider: 'sistecredito',
      event_id: `${_id}.${transactionStatus}`,
      event_type: `transaction.${transactionStatus}`,
      occurred_at: null,
      refs: { provider_transaction_id: _id, provider_reference: invoice, payment_link_id: null },
      // Solo lo necesario: la notificación completa lleva datos del cliente.
      payload: { _id, invoice, transactionStatus },
    },
  };
}
