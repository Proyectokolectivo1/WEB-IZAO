/**
 * Cliente HTTP de la pasarela de Sistecrédito (guías G-ALI-08, G-ALI-09, G-ALI-10, G-ALI-12 y G-SCL-21; D-066).
 * - `POST /pay/create` registra la transacción y `GET /pay/GetTransactionResponse` la consulta (y entrega
 *   `paymentRedirectUrl`, de un solo uso y con unos 15 minutos de vida).
 * - SOLO SERVIDOR. Los errores llevan un código propio: nunca llaves, documentos ni cuerpos de respuesta.
 */
import { z } from 'zod';
import type { SistecreditoCredentials } from './credentials';
import { ESTADOS_SISTECREDITO, type EstadoSistecredito } from './estado';
import type { TransaccionNuevaSistecredito } from './pedido';

export const SISTECREDITO_API_BASE = 'https://api.credinet.co/pay';

export type CodigoErrorSistecredito =
  | 'CREDENCIALES'
  | 'DOCUMENTO'
  | 'FACTURA_EN_USO'
  | 'VALIDACION'
  | 'NO_ENCONTRADA'
  | 'RED'
  | 'HTTP'
  | 'RESPUESTA_INVALIDA';

export class ErrorSistecredito extends Error {
  readonly codigo: CodigoErrorSistecredito;
  readonly reintentable: boolean;
  /** Código numérico de la pasarela (G-ALI-09), si vino. */
  readonly codigoPasarela: string | null;
  constructor(codigo: CodigoErrorSistecredito, codigoPasarela: string | null = null) {
    super(`Sistecrédito: ${codigo}${codigoPasarela ? ` (${codigoPasarela})` : ''}`);
    this.name = 'ErrorSistecredito';
    this.codigo = codigo;
    this.reintentable = codigo === 'RED' || codigo === 'HTTP';
    this.codigoPasarela = codigoPasarela;
  }
}

export interface TransaccionSistecredito {
  id: string;
  invoice: string;
  estado: EstadoSistecredito;
  /** Pesos enteros. `null` si la respuesta no trae un entero (no se aprueba). */
  valor: bigint | null;
  moneda: string;
  urlPago: string | null;
  /** `codeResponse` del medio de pago (800, 801, 802… en rechazos). */
  codigoRespuesta: string | null;
}

const texto = z.union([z.string(), z.number()]).transform(String);
const datosSchema = z.object({
  _id: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  invoice: texto,
  transactionStatus: z.enum(ESTADOS_SISTECREDITO),
  value: z.union([z.number(), z.string()]),
  currency: z.string().max(8),
  paymentMethodResponse: z
    .object({ codeResponse: texto.nullish(), paymentRedirectUrl: z.string().nullish() })
    .nullish(),
});

export function leerTransaccionSistecredito(data: unknown): TransaccionSistecredito | null {
  const p = datosSchema.safeParse(data);
  if (!p.success) return null;
  const d = p.data;
  const valor = /^\d{1,15}(\.0+)?$/.test(String(d.value)) ? BigInt(String(d.value).split('.')[0] as string) : null;
  const url = d.paymentMethodResponse?.paymentRedirectUrl ?? '';
  return {
    id: d._id,
    invoice: d.invoice,
    estado: d.transactionStatus,
    valor,
    moneda: d.currency,
    urlPago: url.startsWith('https://') ? url : null,
    codigoRespuesta: d.paymentMethodResponse?.codeResponse ?? null,
  };
}

function clasificar(status: number, cuerpo: unknown): ErrorSistecredito {
  const c = (cuerpo ?? {}) as { message?: unknown; errorCode?: unknown };
  const desdeMensaje = typeof c.message === 'string' ? /^\s*(\d{3})/.exec(c.message)?.[1] : undefined;
  const codigo = desdeMensaje ?? (typeof c.errorCode === 'number' && c.errorCode >= 600 ? String(c.errorCode) : null);
  const n = Number(codigo ?? 0);
  if (status === 401 || status === 403 || n === 686 || (n >= 690 && n <= 697)) return new ErrorSistecredito('CREDENCIALES', codigo);
  if (n === 708) return new ErrorSistecredito('NO_ENCONTRADA', codigo);
  if (n === 738) return new ErrorSistecredito('FACTURA_EN_USO', codigo);
  if ((n >= 624 && n <= 629) || n === 725 || n === 726) return new ErrorSistecredito('DOCUMENTO', codigo);
  if (status >= 500 || n === 684 || n === 709) return new ErrorSistecredito('HTTP', codigo);
  return new ErrorSistecredito('VALIDACION', codigo);
}

export interface OpcionesClienteSistecredito {
  credenciales: SistecreditoCredentials;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ClienteSistecredito {
  crearTransaccion(cuerpo: TransaccionNuevaSistecredito): Promise<TransaccionSistecredito>;
  consultarTransaccion(id: string): Promise<TransaccionSistecredito>;
}

export function crearClienteSistecredito(o: OpcionesClienteSistecredito): ClienteSistecredito {
  const c = o.credenciales;
  const fetchImpl = o.fetchImpl ?? fetch;

  async function pedir(ruta: string, cuerpo?: unknown): Promise<TransaccionSistecredito> {
    let res: Response;
    try {
      res = await fetchImpl(`${SISTECREDITO_API_BASE}${ruta}`, {
        method: cuerpo === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'application/json',
          'Ocp-Apim-Subscription-Key': c.subscriptionKey,
          ApplicationKey: c.applicationKey,
          ApplicationToken: c.applicationToken,
          SCLocation: '0,0',
          SCOrigen: c.ambiente === 'production' ? 'Production' : 'Staging',
          country: 'co',
          ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
        redirect: 'error',
        signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      });
    } catch {
      throw new ErrorSistecredito('RED');
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      if (res.ok) throw new ErrorSistecredito('RESPUESTA_INVALIDA');
    }
    const r = (json ?? {}) as { errorCode?: unknown; data?: unknown };
    if (!res.ok || (typeof r.errorCode === 'number' && r.errorCode !== 0)) throw clasificar(res.status, json);
    const t = leerTransaccionSistecredito(r.data);
    if (!t) throw new ErrorSistecredito('RESPUESTA_INVALIDA');
    return t;
  }

  return {
    crearTransaccion: (cuerpo) => pedir('/create', cuerpo),
    consultarTransaccion: (id) => pedir(`/GetTransactionResponse?transactionId=${encodeURIComponent(id)}`),
  };
}

/** "Probar conexión": consulta una transacción inexistente. «No encontrada» significa que las llaves pasan. */
export async function probarCredencialesSistecredito(
  credenciales: SistecreditoCredentials,
  o: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ ok: boolean; message: string }> {
  const bien = { ok: true, message: 'Conexión con Sistecrédito correcta.' };
  try {
    await crearClienteSistecredito({ credenciales, ...o }).consultarTransaccion('000000000000000000000000');
    return bien;
  } catch (e) {
    const codigo = e instanceof ErrorSistecredito ? e.codigo : 'RED';
    if (codigo === 'NO_ENCONTRADA') return bien;
    if (codigo === 'CREDENCIALES') return { ok: false, message: 'Sistecrédito rechazó las llaves (revisa también el ambiente).' };
    if (codigo === 'RED') return { ok: false, message: 'No se pudo contactar a Sistecrédito. Inténtalo de nuevo.' };
    return { ok: false, message: 'Sistecrédito respondió algo inesperado. Inténtalo de nuevo.' };
  }
}
