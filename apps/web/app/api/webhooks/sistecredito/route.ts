import type { VerifiedEvent } from '@izao/core/contracts';
import { clienteDb } from '@/lib/db/cliente';
import { credencialesSistecreditoActivas } from '@/lib/checkout/fuente-pagos-supabase';
import { encolarJobSistecredito } from './cola';
import { manejarWebhookSistecredito } from './manejar';

/** `POST /api/webhooks/sistecredito` (§12.4, D-066): es el `urlConfirmation`. Lógica en `./manejar.ts`. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function registrar(e: VerifiedEvent): Promise<{ procesado: boolean }> {
  const db = clienteDb();
  const ins = await db
    .from('webhook_events')
    .upsert(
      { provider: 'sistecredito', event_id: e.event_id, signature_valid: true, payload: e.payload as never },
      { onConflict: 'provider,event_id', ignoreDuplicates: true },
    );
  if (ins.error) throw new Error(`webhook_events: ${ins.error.code ?? 'error'}`);
  const { data, error } = await db
    .from('webhook_events')
    .select('processed_at')
    .eq('provider', 'sistecredito')
    .eq('event_id', e.event_id)
    .single();
  if (error) throw new Error(`webhook_events: ${error.code ?? 'error'}`);
  return { procesado: data.processed_at !== null };
}

export async function POST(req: Request) {
  return manejarWebhookSistecredito(req, {
    credenciales: credencialesSistecreditoActivas,
    registrar,
    encolar: encolarJobSistecredito,
  });
}
