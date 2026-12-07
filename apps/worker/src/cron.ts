import type { Queue } from 'bullmq';
import { CRON_BARRIDO_PEDIDOS, JOB_BARRIDO_PEDIDOS } from './jobs/cod/barrido.js';
import { CRON_BILLETERA_MASTERSHOP, CRON_POLLING_MASTERSHOP, JOB_BILLETERA_MASTERSHOP, JOB_POLLING_MASTERSHOP } from './jobs/sync/index.js';
import { JOB_METRICS_RECOMPUTE_RECENT } from './jobs/metrics/recalcular-dia.js';
import { CRON_MEDIA_BORRAR_ARCHIVOS, JOB_MEDIA_BORRAR_ARCHIVOS } from './jobs/media/borrar-archivos.js';
import { CRON_CHAT_PURGAR, JOB_CHAT_PURGAR } from './jobs/chat/purgar-conversaciones.js';
import { CRON_AVISO_CORREO, JOB_AVISO_CORREO } from './jobs/correo/aviso-pedidos.js';
import { JOB_PURGAR_AUDIT_LOG } from './jobs/purgar-audit-log.js';

/**
 * Tareas repetibles (cron). `upsertJobScheduler` es idempotente: reiniciar el
 * worker no duplica la programación. Zona horaria de negocio: America/Bogota.
 */
export async function registrarCron(colaSistema: Queue): Promise<void> {
  await colaSistema.upsertJobScheduler(
    'latido',
    { pattern: '*/5 * * * *', tz: 'America/Bogota' },
    { name: 'latido', data: {} },
  );
  // Purga diaria de eventos antiguos de sesión de admin (03:30 Bogotá).
  await colaSistema.upsertJobScheduler(
    JOB_PURGAR_AUDIT_LOG,
    { pattern: '30 3 * * *', tz: 'America/Bogota' },
    { name: JOB_PURGAR_AUDIT_LOG, data: {} },
  );
  // Barrido de pedidos vencidos, reservas huérfanas y contra entrega sin link (idempotente).
  await colaSistema.upsertJobScheduler(
    JOB_BARRIDO_PEDIDOS,
    { pattern: CRON_BARRIDO_PEDIDOS, tz: 'America/Bogota' },
    { name: JOB_BARRIDO_PEDIDOS, data: {} },
  );
  // Respaldo de webhooks de MasterShop: polling cada 10 min y conciliación de billetera cada hora (minuto 7).
  await colaSistema.upsertJobScheduler(
    JOB_POLLING_MASTERSHOP,
    { pattern: CRON_POLLING_MASTERSHOP, tz: 'America/Bogota' },
    { name: JOB_POLLING_MASTERSHOP, data: {} },
  );
  await colaSistema.upsertJobScheduler(
    JOB_BILLETERA_MASTERSHOP,
    { pattern: CRON_BILLETERA_MASTERSHOP, tz: 'America/Bogota' },
    { name: JOB_BILLETERA_MASTERSHOP, data: {} },
  );
  // Recalculo nocturno de métricas: 60 días por país (CO y EC), 03:30 Bogotá. El manejador encola cada día con deduplicación.
  await colaSistema.upsertJobScheduler(
    JOB_METRICS_RECOMPUTE_RECENT,
    { pattern: '30 3 * * *', tz: 'America/Bogota' },
    { name: JOB_METRICS_RECOMPUTE_RECENT, data: {} },
  );
  // Borrado físico de archivos de media anonimizados (cola media_file_deletions), cada 15 min; idempotente.
  await colaSistema.upsertJobScheduler(
    JOB_MEDIA_BORRAR_ARCHIVOS,
    { pattern: CRON_MEDIA_BORRAR_ARCHIVOS, tz: 'America/Bogota' },
    { name: JOB_MEDIA_BORRAR_ARCHIVOS, data: {} },
  );
  // Aviso por correo de pedidos nuevos (D-065), cada minuto; idempotente.
  await colaSistema.upsertJobScheduler(
    JOB_AVISO_CORREO,
    { pattern: CRON_AVISO_CORREO, tz: 'America/Bogota' },
    { name: JOB_AVISO_CORREO, data: {} },
  );
  // Retención del chatbot (180 días): borra conversaciones viejas por lotes, 03:45 Bogotá; idempotente.
  await colaSistema.upsertJobScheduler(
    JOB_CHAT_PURGAR,
    { pattern: CRON_CHAT_PURGAR, tz: 'America/Bogota' },
    { name: JOB_CHAT_PURGAR, data: {} },
  );
}
