/** `FuentePagosSistecredito` sobre Supabase con el cliente de servicio (SOLO SERVIDOR). */
import 'server-only';
import { toSafeNumber } from '@izao/core/money';
import { ErrorDb, clienteDb } from '@/lib/db/cliente';
import { fuenteAddiSupabase } from './fuente-addi-supabase';
import { credencialesSistecreditoActivas, fuentePagosSupabase } from './fuente-pagos-supabase';
import type { FuentePagosSistecredito, IntentoSistecredito } from './pago-sistecredito';

const COLUMNAS = 'id,status,checkout_url,provider_reference,created_at';

function aIntento(f: Record<string, unknown>): IntentoSistecredito {
  return {
    id: String(f.id),
    status: f.status as IntentoSistecredito['status'],
    checkout_url: (f.checkout_url as string | null) ?? null,
    provider_reference: (f.provider_reference as string | null) ?? null,
    created_at: new Date(String(f.created_at)),
  };
}

function fallo(error: { code?: string } | null): never {
  throw new ErrorDb('payments', 'rpc', 'consulta fallida', error?.code ?? null);
}

export const fuenteSistecreditoSupabase: FuentePagosSistecredito = {
  // La misma lectura del pedido que pide Addi: líneas, documento, totales y token.
  pedidoPorId: fuenteAddiSupabase.pedidoAddiPorId,
  async intentos(orderId) {
    const { data, error } = await clienteDb()
      .from('payments')
      .select(COLUMNAS)
      .eq('order_id', orderId)
      .eq('provider', 'sistecredito')
      .eq('purpose', 'financing')
      .order('created_at', { ascending: true });
    if (error) fallo(error);
    return (data ?? []).map(aIntento);
  },
  credenciales: credencialesSistecreditoActivas,
  async insertarIntento(n) {
    const { data, error } = await clienteDb()
      .from('payments')
      .insert({
        order_id: n.order_id,
        provider: 'sistecredito',
        purpose: 'financing',
        amount: toSafeNumber(n.amount),
        currency_code: n.currency_code,
        status: 'created',
        provider_reference: n.provider_reference,
        expires_at: n.expires_at.toISOString(),
      })
      .select(COLUMNAS)
      .single();
    if (error?.code === '23505') return { ok: false };
    if (error || !data) fallo(error);
    return { ok: true, intento: aIntento(data) };
  },
  async completarIntento(id, c) {
    const { error } = await clienteDb()
      .from('payments')
      .update({
        status: c.status,
        checkout_url: c.checkout_url,
        ...(c.transaction_id ? { provider_transaction_id: c.transaction_id } : {}),
        ...(c.error ? { raw_last_event: { origen: 'crear_transaccion', error: c.error } } : {}),
      })
      .eq('id', id)
      .eq('provider', 'sistecredito')
      // Solo un intento aún `created`: nunca pisa lo que ya escribió el job.
      .eq('status', 'created');
    if (error) fallo(error);
  },
  aplicarTransicion: fuentePagosSupabase.aplicarTransicion,
};
