/**
 * Cola `contraentrega` del worker (dueño: izao-pagos, D-025, D-064). El arranque (izao-infra) debe:
 *   createWorker(COLA_COD, crearProcesadorCod(dependenciasCodDesdeEnv()), connection)
 * y pasar `cancelarJobsCod(cola, …)` a las dependencias del job de pagos (quita jobs programados antes de D-064).
 */
import { DelayedError, type Job, type Processor, type Queue } from 'bullmq';
import {
  COLA_COD,
  crearClienteWhatsApp,
  JOB_COD_ABANDONO,
  JOB_COD_AVISO_CANCELACION,
  JOB_COD_INICIAR,
  JOB_COD_RECORDATORIO,
  JOB_COD_REENVIAR,
  jobIdCodAbandono,
  jobIdCodRecordatorio,
} from '@izao/whatsapp';
import { iniciarCod, reenviarCod, type DepsCod } from './flujo.js';
import { crearFuenteCodPostgrest } from './fuente-postgrest.js';
import { conRecalculoMetricas, type RecalcularMetricasPedido } from '../metrics/tras-transicion.js';

export { COLA_COD };

/** Respaldo por correo del cobro (lo usa el webhook de WhatsApp). No hay proveedor de correo definido. */
export type CorreoRespaldo = (c: { order_id: string; email: string; url: string }) => Promise<void>;

/** Variables: SUPABASE_URL, SUPABASE_SECRET_KEY, APP_ENCRYPTION_KEY. */
export function dependenciasCodDesdeEnv(
  /** Encola `metrics.recompute_day` tras cada transición aplicada. */
  recalcularMetricas?: RecalcularMetricasPedido,
  /** D-069: `carrier.create` tras confirmar un pedido sin abono. */
  encolarTransportadora?: (orderId: string) => Promise<void>,
  /** D-075: Purchase de Meta al recibir el pedido. */
  alRecibir?: (orderId: string) => Promise<void>,
): DepsCod {
  const supabaseUrl = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const claveCifrado = process.env.APP_ENCRYPTION_KEY;
  if (!supabaseUrl || !secretKey || !claveCifrado) {
    throw new Error('Faltan SUPABASE_URL, SUPABASE_SECRET_KEY o APP_ENCRYPTION_KEY para la cola de contra entrega');
  }
  return {
    fuente: conRecalculoMetricas(crearFuenteCodPostgrest({ supabaseUrl, secretKey, claveCifrado }), recalcularMetricas),
    whatsapp: (c) => crearClienteWhatsApp(c),
    ...(encolarTransportadora ? { encolarTransportadora } : {}),
    ...(recalcularMetricas ? { trasConfirmar: recalcularMetricas } : {}),
    ...(alRecibir ? { alRecibir } : {}),
  };
}
export { ErrorReintentableCod, iniciarCod, reenviarCod } from './flujo.js';

/** Tope de recordatorios que se intentan cancelar por pedido (más que cualquier configuración razonable). */
const MAX_RECORDATORIOS = 24;

export async function cancelarJobsCod(cola: Queue, orderId: string): Promise<void> {
  const ids = [jobIdCodAbandono(orderId)];
  for (let n = 1; n <= MAX_RECORDATORIOS; n += 1) ids.push(jobIdCodRecordatorio(orderId, n));
  // `remove` devuelve 0 si el job no existe o está activo (bloqueado): en ambos casos el job relee el estado.
  await Promise.all(ids.map((id) => cola.remove(id)));
}

function uuid(d: unknown): string | null {
  const v = (d as { order_id?: unknown } | null)?.order_id;
  return typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
}

export function crearProcesadorCod(deps: DepsCod): Processor {
  return async (job: Job, token?: string) => {
    const orderId = uuid(job.data);
    if (!orderId) return { ok: false, motivo: 'datos_invalidos' };
    let r;
    switch (job.name) {
      case JOB_COD_INICIAR:
        r = await iniciarCod(orderId, deps);
        break;
      // Programados antes de D-064: ya no hay recordatorios, abandono ni aviso de cancelación.
      case JOB_COD_RECORDATORIO:
      case JOB_COD_ABANDONO:
      case JOB_COD_AVISO_CANCELACION:
        return { ok: true, ignorado: job.name };
      case JOB_COD_REENVIAR: {
        const iso = (job.data as { solicitado_en?: unknown }).solicitado_en;
        const solicitado = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(iso) ? new Date(iso) : null;
        if (!solicitado || Number.isNaN(solicitado.getTime())) return { ok: false, motivo: 'datos_invalidos' };
        r = await reenviarCod(orderId, solicitado, deps);
        if (r.accion === 'reprogramado' && r.en && token) {
          await job.moveToDelayed(r.en.getTime(), token);
          throw new DelayedError();
        }
        break;
      }
      default:
        return { ok: true, ignorado: job.name };
    }
    console.log(`[worker] ${job.name}: ${r.accion}`);
    return r;
  };
}
