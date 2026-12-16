import { writeFileSync } from 'node:fs';
import type { Worker } from 'bullmq';
import { cancelarJobsCod, crearProcesadorCod, dependenciasCodDesdeEnv } from './jobs/cod/index.js';
import { barrerPedidos, dependenciasBarridoDesdeEnv, JOB_BARRIDO_PEDIDOS } from './jobs/cod/barrido.js';
import { crearProcesadorWhatsApp, dependenciasWhatsAppDesdeEnv } from './jobs/whatsapp/evento.js';
import { crearProcesadorPagos, dependenciasPagosDesdeEnv } from './jobs/payments/index.js';
import {
  crearProcesadorCarrier,
  dependenciasCarrierDesdeEnv,
  encolarTransportadora,
  programadorCarrier,
} from './jobs/carrier/index.js';
import {
  billeteraMasterShop,
  dependenciasBilleteraDesdeEnv,
  dependenciasPollingDesdeEnv,
  JOB_BILLETERA_MASTERSHOP,
  JOB_POLLING_MASTERSHOP,
  pollingMasterShop,
} from './jobs/sync/index.js';
import {
  crearManejadorRecalculoDia,
  crearManejadorRecalculoReciente,
  dependenciasMetricasDesdeEnv,
  JOB_METRICS_RECOMPUTE_DAY,
  JOB_METRICS_RECOMPUTE_RECENT,
} from './jobs/metrics/recalcular-dia.js';
import { recalculadorMetricasDesdeEnv } from './jobs/metrics/tras-transicion.js';
import {
  crearManejadorCapiCompra,
  dependenciasConversionesDesdeEnv,
  JOB_META_CAPI_PURCHASE,
} from './jobs/meta/conversiones.js';
import { combinarTrasTransicion, encolarCapiDesdeEnv } from './jobs/meta/tras-transicion.js';
import { borrarArchivosPendientes, dependenciasBorradosDesdeEnv, JOB_MEDIA_BORRAR_ARCHIVOS } from './jobs/media/borrar-archivos.js';
import { dependenciasChatDesdeEnv, JOB_CHAT_PURGAR, purgarConversacionesChat } from './jobs/chat/purgar-conversaciones.js';
import { avisarPedidosNuevos, dependenciasAvisoCorreoDesdeEnv, JOB_AVISO_CORREO } from './jobs/correo/aviso-pedidos.js';
import { registrarCron } from './cron.js';
import { createConnection, createQueue, createWorker, crearProcesadorSistema, QUEUE_NAMES } from './queues.js';

async function main(): Promise<void> {
  const connection = createConnection();
  const cola = createQueue(QUEUE_NAMES.sistema, connection);
  const colaCod = createQueue(QUEUE_NAMES.contraentrega, connection);
  const colaCarrier = createQueue(QUEUE_NAMES.carrier, connection);
  // Enganche común tras cada transición aplicada: recálculo de métricas y, si el pedido ya está pagado, Purchase a Meta (§23.2).
  const encolarCapi = encolarCapiDesdeEnv(cola);
  const recalcularMetricas = combinarTrasTransicion(recalculadorMetricasDesdeEnv(cola), encolarCapi);
  const worker = createWorker(
    QUEUE_NAMES.sistema,
    crearProcesadorSistema({
      [JOB_POLLING_MASTERSHOP]: async () => pollingMasterShop(dependenciasPollingDesdeEnv(colaCarrier)),
      [JOB_BILLETERA_MASTERSHOP]: async () =>
        billeteraMasterShop(dependenciasBilleteraDesdeEnv(process.env, recalcularMetricas)),
      [JOB_METRICS_RECOMPUTE_DAY]: crearManejadorRecalculoDia(dependenciasMetricasDesdeEnv()),
      [JOB_METRICS_RECOMPUTE_RECENT]: crearManejadorRecalculoReciente(cola),
      [JOB_META_CAPI_PURCHASE]: crearManejadorCapiCompra(dependenciasConversionesDesdeEnv()),
      [JOB_MEDIA_BORRAR_ARCHIVOS]: async () => borrarArchivosPendientes(dependenciasBorradosDesdeEnv()),
      [JOB_AVISO_CORREO]: async () => avisarPedidosNuevos(dependenciasAvisoCorreoDesdeEnv()),
      [JOB_CHAT_PURGAR]: async () => purgarConversacionesChat(dependenciasChatDesdeEnv()),
      [JOB_BARRIDO_PEDIDOS]: async () =>
        barrerPedidos(
          dependenciasBarridoDesdeEnv(colaCod, (id) => cancelarJobsCod(colaCod, id), recalcularMetricas),
        ),
    }),
    connection,
  );
  const workerPagos = createWorker(
    QUEUE_NAMES.pagos,
    crearProcesadorPagos(
      dependenciasPagosDesdeEnv(
        encolarTransportadora(colaCarrier),
        (orderId) => cancelarJobsCod(colaCod, orderId),
        recalcularMetricas,
      ),
    ),
    connection,
  );

  const trabajadores: Worker[] = [worker, workerPagos];
  trabajadores.push(
    createWorker(QUEUE_NAMES.contraentrega, crearProcesadorCod(dependenciasCodDesdeEnv(recalcularMetricas, encolarTransportadora(colaCarrier), encolarCapi)),
      connection),
  );
  trabajadores.push(
    createWorker(
      QUEUE_NAMES.carrier,
      crearProcesadorCarrier(dependenciasCarrierDesdeEnv(programadorCarrier(colaCarrier), process.env, recalcularMetricas)),
      connection,
    ),
  );
  const colaWhatsapp = createQueue(QUEUE_NAMES.whatsapp, connection);
  trabajadores.push(
    createWorker(QUEUE_NAMES.whatsapp, crearProcesadorWhatsApp(dependenciasWhatsAppDesdeEnv()), connection),
  );

  for (const w of trabajadores) {
    w.on('failed', (job, err) => {
      console.error(`[worker] ${w.name} job ${job?.id ?? '?'} falló: ${err.message}`);
    });
  }

  await connection.ping();
  await registrarCron(cola);
  console.log('[worker] conectado a Redis y escuchando colas');

  // Latido para el healthcheck de Docker: archivo que se renueva mientras Redis responde.
  const ARCHIVO_LATIDO = process.env.WORKER_HEARTBEAT_FILE ?? '/tmp/worker-alive';
  const latir = (): void => {
    connection
      .ping()
      .then(() => writeFileSync(ARCHIVO_LATIDO, String(Date.now())))
      .catch((err: Error) => console.error(`[worker] latido falló: ${err.message}`));
  };
  latir();
  const intervaloLatido = setInterval(latir, 15_000);

  let cerrando = false;
  const cerrar = async (senal: string): Promise<void> => {
    if (cerrando) return;
    cerrando = true;
    clearInterval(intervaloLatido);
    console.log(`[worker] ${senal} recibido, cerrando`);
    try {
      await Promise.all(trabajadores.map((w) => w.close()));
      await colaCod.close();
      await colaCarrier.close();
      await colaWhatsapp.close();
      await cola.close();
      await connection.quit();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void cerrar('SIGTERM'));
  process.on('SIGINT', () => void cerrar('SIGINT'));
}

main().catch((err) => {
  console.error('[worker] error fatal:', err);
  process.exit(1);
});
