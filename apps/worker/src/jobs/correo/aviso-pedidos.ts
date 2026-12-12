/**
 * Job `correo.aviso_pedidos` (D-065): envía por correo el detalle de cada pedido nuevo. Corre cada minuto; sin
 * credencial activa `correo` no hace nada. Idempotente: el pedido avisado queda con el evento `aviso_correo`
 * (si el envío falla, se reintenta en la siguiente corrida).
 */
import nodemailer from 'nodemailer';
import { byteaDesdePostgrest, descifrarCredenciales } from '@izao/core/credentials';
import { formatMoney, fromDbAmount, money, type CurrencyCode } from '@izao/core/money';
import { crearClientePostgrest } from '../postgrest.js';

export const JOB_AVISO_CORREO = 'correo.aviso_pedidos';
export const CRON_AVISO_CORREO = '* * * * *';
export const EVENTO_AVISO_CORREO = 'aviso_correo';
/** No se avisan pedidos más viejos: evita una avalancha al activar la credencial. */
const VENTANA_MS = 6 * 60 * 60 * 1000;

export interface ConfigCorreo {
  usuario: string;
  clave: string;
  destinatarios: string;
}

export interface PedidoAviso {
  id: string;
  numero: string;
  pais: string;
  moneda: string;
  total: bigint;
  metodo: string;
  cliente: string;
  telefono: string;
  ciudad: string;
  direccion: string;
  productos: { nombre: string; cantidad: number }[];
}

export interface DepsAvisoCorreo {
  config(): Promise<ConfigCorreo | null>;
  pendientes(desde: Date): Promise<PedidoAviso[]>;
  enviar(config: ConfigCorreo, asunto: string, texto: string): Promise<void>;
  marcar(orderId: string): Promise<void>;
  urlSitio: string;
  ahora?: () => Date;
}

const METODOS: Record<string, string> = { wompi: 'Pago en línea (Wompi)', addi: 'Addi', sistecredito: 'Sistecrédito', cod: 'Contra entrega', manual: 'Manual' };

export function redactarAviso(p: PedidoAviso, urlSitio: string): { asunto: string; texto: string } {
  const total = formatMoney(money(p.total, p.moneda as CurrencyCode));
  return {
    asunto: `Nuevo pedido ${p.numero} · ${total}`,
    texto: [
      `Entró el pedido ${p.numero} por ${total}.`,
      '',
      `Cliente: ${p.cliente}`,
      `WhatsApp: ${p.telefono}`,
      `Pago: ${METODOS[p.metodo] ?? p.metodo}`,
      `Envío: ${[p.direccion, p.ciudad, p.pais].filter(Boolean).join(', ')}`,
      '',
      'Productos:',
      ...p.productos.map((x) => `- ${x.cantidad} × ${x.nombre}`),
      '',
      `Ver en el panel: ${urlSitio.replace(/\/+$/, '')}/admin/pedidos/${p.id}`,
    ].join('\n'),
  };
}

export async function avisarPedidosNuevos(deps: DepsAvisoCorreo): Promise<{ enviados: number; errores: number }> {
  const r = { enviados: 0, errores: 0 };
  const config = await deps.config();
  if (!config) return r;
  const ahora = (deps.ahora ?? (() => new Date()))();
  for (const p of await deps.pendientes(new Date(ahora.getTime() - VENTANA_MS))) {
    try {
      const { asunto, texto } = redactarAviso(p, deps.urlSitio);
      await deps.enviar(config, asunto, texto);
      await deps.marcar(p.id);
      r.enviados += 1;
    } catch (e) {
      r.errores += 1;
      // Sin el mensaje del error: puede traer la dirección o la clave.
      console.error(`[correo] no se pudo avisar el pedido ${p.numero}: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return r;
}

export function dependenciasAvisoCorreoDesdeEnv(env: NodeJS.ProcessEnv = process.env): DepsAvisoCorreo {
  const { SUPABASE_URL: supabaseUrl, SUPABASE_SECRET_KEY: secretKey, APP_ENCRYPTION_KEY: claveCifrado, SITE_URL: urlSitio } = env;
  if (!supabaseUrl || !secretKey || !claveCifrado || !urlSitio) throw new Error('Faltan variables de entorno para el aviso por correo');
  const c = crearClientePostgrest({ supabaseUrl, secretKey, claveCifrado });
  const txt = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    urlSitio,
    async config() {
      const [f] = await c.filas('integration_credentials', `integration_credentials?provider=eq.correo&country_code=is.null&is_active=is.true&select=environment,data_encrypted,iv,key_version&limit=1`);
      if (!f) return null;
      const v = await descifrarCredenciales(
        claveCifrado,
        { provider: 'correo', country_code: null, environment: f.environment === 'sandbox' ? 'sandbox' : 'production' },
        { data_encrypted: byteaDesdePostgrest(String(f.data_encrypted)), iv: byteaDesdePostgrest(String(f.iv)), key_version: Number(f.key_version) },
      );
      const { usuario, clave, destinatarios } = v;
      return usuario && clave && destinatarios ? { usuario, clave: clave.replace(/\s+/g, ''), destinatarios } : null;
    },
    async pendientes(desde) {
      const filas = await c.filas(
        'orders',
        `orders?created_at=gte.${encodeURIComponent(desde.toISOString())}&status=not.in.(pendiente_pago,pago_rechazado,expirado)&select=id,number,country_code,currency_code,total_customer,payment_method,contact_first_name,contact_last_name,contact_phone_e164,shipping_city_name,shipping_address1,order_items(name_snapshot,quantity),order_events(id)&order_events.type=eq.${EVENTO_AVISO_CORREO}&order=created_at.asc&limit=100`,
      );
      return filas
        .filter((f) => Array.isArray(f.order_events) && f.order_events.length === 0)
        .map((f) => ({
          id: txt(f.id),
          numero: txt(f.number),
          pais: txt(f.country_code),
          moneda: txt(f.currency_code),
          total: fromDbAmount(f.total_customer as string | number),
          metodo: txt(f.payment_method),
          cliente: `${txt(f.contact_first_name)} ${txt(f.contact_last_name)}`.trim(),
          telefono: txt(f.contact_phone_e164),
          ciudad: txt(f.shipping_city_name),
          direccion: txt(f.shipping_address1),
          productos: (Array.isArray(f.order_items) ? (f.order_items as Record<string, unknown>[]) : []).map((i) => ({ nombre: txt(i.name_snapshot), cantidad: Number(i.quantity) })),
        }));
    },
    async enviar(config, asunto, texto) {
      const transporte = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: config.usuario, pass: config.clave } });
      await transporte.sendMail({ from: config.usuario, to: config.destinatarios, subject: asunto, text: texto });
    },
    async marcar(orderId) {
      await c.pedir('order_events', `order_events`, {
        method: 'POST',
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({ order_id: orderId, type: EVENTO_AVISO_CORREO, actor: 'system', payload: {} }),
      });
    },
  };
}
