/**
 * `urlConfirmation` de Sistecrédito (§12.4, D-066). Cuerpo con tope → HMAC propio en `extraData.Authentication` →
 * registro idempotente en `webhook_events (provider sistecredito, event_id = _id.estado)` → encolar
 * `sistecredito.transaccion` → 200. Aquí no cambia ningún pedido: el job consulta la pasarela.
 * Autenticación inválida: 401 sin registrar. Cuerpo inválido: 400. Sin credenciales o infraestructura caída: 503.
 */
import type { VerifiedEvent } from '@izao/core/contracts';
import { verificarWebhookSistecredito, type DatosJobSistecredito } from '@izao/sistecredito';

export interface DepsWebhookSistecredito {
  /** Credencial activa (CO); `null` si no hay o está incompleta. */
  credenciales(): Promise<{ applicationToken: string } | null>;
  /** Inserta si no existe; devuelve si ese evento ya se procesó. */
  registrar(evento: VerifiedEvent): Promise<{ procesado: boolean }>;
  encolar(datos: DatosJobSistecredito): Promise<void>;
}

const MAX_BYTES = 32 * 1024;

function json(cuerpo: unknown, status: number): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function manejarWebhookSistecredito(req: Request, deps: DepsWebhookSistecredito): Promise<Response> {
  if (Number(req.headers.get('content-length') ?? '0') > MAX_BYTES) return json({ error: 'PAYLOAD_TOO_LARGE' }, 413);
  const crudo = new Uint8Array(await req.arrayBuffer());
  if (crudo.byteLength > MAX_BYTES) return json({ error: 'PAYLOAD_TOO_LARGE' }, 413);

  try {
    const claves = await deps.credenciales();
    if (!claves) {
      console.error('[webhook sistecredito] sin credenciales activas');
      return json({ error: 'UNAVAILABLE' }, 503);
    }
    const v = verificarWebhookSistecredito(crudo, claves);
    if (!v.ok) {
      console.warn(`[webhook sistecredito] rechazado: ${v.motivo}`);
      return v.motivo === 'autenticacion' ? json({ error: 'UNAUTHORIZED' }, 401) : json({ error: 'INVALID_INPUT' }, 400);
    }
    const r = await deps.registrar(v.evento);
    if (!r.procesado) await deps.encolar({ event_id: v.evento.event_id, transaction_id: v.transactionId });
    return json({ ok: true }, 200);
  } catch (err) {
    console.error(`[webhook sistecredito] falla interna: ${err instanceof Error ? err.name : 'error'}`);
    return json({ error: 'UNAVAILABLE' }, 503);
  }
}
