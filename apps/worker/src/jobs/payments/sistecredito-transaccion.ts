/**
 * Job `sistecredito.transaccion` (cola `pagos`, §12.4, D-066) y núcleo de su conciliación. La notificación solo dice
 * QUÉ transacción mirar: el estado, la factura y el monto se consultan en la pasarela (contraste antifraude,
 * G-ALI-12) y se comparan con `payments` antes de tocar el pedido. Idempotente.
 */
import { ErrorSistecredito, estadoPagoSistecredito, type ClienteSistecredito, type SistecreditoCredentials } from '@izao/sistecredito';
import { ErrorReintentable, type AccionPago, type ResultadoJob } from './aprobacion.js';
import { aplicarEstadoFinanciacion } from './financiacion.js';
import type { FuenteFinanciacionWorker, PagoFila } from './fuente.js';

export interface FuenteSistecreditoWorker extends FuenteFinanciacionWorker {
  /** Credenciales activas para CO, ya descifradas; `null` si no hay o están mal. */
  credencialesSistecredito(): Promise<SistecreditoCredentials | null>;
}

export interface DepsJobSistecredito {
  fuente: FuenteSistecreditoWorker;
  cliente: (c: SistecreditoCredentials) => ClienteSistecredito;
  /** Encola `carrier.create` (idempotente por pedido). */
  encolarTransportadora: (orderId: string) => Promise<void>;
  ahora?: () => Date;
}

export interface DatosTransaccionSistecredito {
  event_id: string;
  transaction_id: string;
}

const JOB = 'sistecredito.transaccion';

export async function procesarTransaccionSistecredito(
  datos: DatosTransaccionSistecredito,
  deps: DepsJobSistecredito,
): Promise<ResultadoJob> {
  const { fuente } = deps;
  const terminar = async (accion: AccionPago, orderId: string | null, ok: boolean): Promise<ResultadoJob> => {
    await fuente.marcarWebhook(datos.event_id, ok ? { ok: true } : { ok: false, error: accion });
    return { accion, order_id: orderId };
  };

  const creds = await fuente.credencialesSistecredito();
  if (!creds) throw new ErrorReintentable('sin_credenciales', JOB);
  let t;
  try {
    t = await deps.cliente(creds).consultarTransaccion(datos.transaction_id);
  } catch (e) {
    const codigo = e instanceof ErrorSistecredito ? e.codigo : 'RED';
    if (codigo === 'NO_ENCONTRADA') return terminar('transaccion_inexistente', null, false);
    throw new ErrorReintentable(codigo, JOB);
  }
  if (t.id !== datos.transaction_id) return terminar('transaccion_inexistente', null, false);

  const [fila] = await fuente.pagosPorReferencia(t.invoice);
  if (!fila) return terminar('pago_no_encontrado', null, false);
  const pago: PagoFila = { ...fila };
  if (pago.purpose !== 'financing') return terminar('proposito_no_soportado', pago.order_id, false);
  const pedido = await fuente.pedido(pago.order_id);
  if (!pedido) return terminar('pedido_no_encontrado', pago.order_id, false);

  const ref = { payment_id: pago.id, reference: t.invoice, transaction_id: t.id };
  if (pedido.payment_method !== 'sistecredito') {
    await fuente.registrarAlerta(pedido.id, 'proposito_no_coincide', { ...ref, metodo: pedido.payment_method });
    return terminar('estado_inesperado', pedido.id, false);
  }
  if (pago.provider_transaction_id !== null && pago.provider_transaction_id !== t.id) {
    await fuente.registrarAlerta(pedido.id, 'solicitud_distinta', { ...ref, guardada: pago.provider_transaction_id });
    return terminar('solicitud_distinta', pedido.id, false);
  }
  const status = estadoPagoSistecredito(t.estado);
  if (status === 'approved' && (t.valor !== pago.amount || t.moneda !== pago.currency_code)) {
    await fuente.registrarAlerta(pedido.id, 'monto_no_coincide', {
      ...ref,
      esperado: pago.amount.toString(),
      recibido: t.valor?.toString() ?? '',
      moneda: t.moneda,
    });
    return terminar('monto_no_coincide', pedido.id, false);
  }
  return aplicarEstadoFinanciacion(
    deps,
    pedido,
    pago,
    {
      proveedor: 'sistecredito',
      job: JOB,
      status,
      transactionId: t.id,
      raw: { estado: t.estado, codigo: t.codigoRespuesta, valor: t.valor?.toString() ?? null },
      ref,
    },
    terminar,
    (deps.ahora ?? (() => new Date()))(),
  );
}
