/**
 * Jobs de contra entrega cerrada por WhatsApp (D-064, dueño: izao-pagos). Cola `contraentrega`:
 * - `cod.iniciar`: envía una vez el mensaje `cobro_abono` ("un asesor te escribirá"). No crea link de Wompi ni
 *   programa recordatorios o abandono: el asesor registra el abono (o continúa sin él) en el panel.
 * - `cod.reenviar`: "Reenviar mensaje" del panel.
 * Idempotente (filas reutilizables y estado releído) y el reloj se inyecta. Plantilla, horario silencioso y tope son
 * datos de la base.
 */
import { formatMoney, money } from '@izao/core/money';
import {
  ErrorWhatsApp,
  mensajePlantilla,
  type ClienteWhatsApp,
  type CredencialesWhatsApp,
  type PlantillaWhatsApp,
  type ValoresCobro,
} from '@izao/whatsapp';
import type { FuenteCod, PedidoCod } from './fuente.js';
import { enSilencio, finDelSilencio } from './plan.js';

export class ErrorReintentableCod extends Error {
  constructor(motivo: string) {
    super(`cod: ${motivo}`);
    this.name = 'ErrorReintentableCod';
  }
}

export interface DepsCod {
  fuente: FuenteCod;
  whatsapp: (c: CredencialesWhatsApp) => ClienteWhatsApp;
  ahora?: () => Date;
  /** D-069: encola `carrier.create` tras confirmar sin abono. Sin él, el pedido confirmado queda para «Reintentar». */
  encolarTransportadora?: (orderId: string) => Promise<void>;
  /** Tras confirmar sin abono (la transición la aplica la RPC): métricas y Purchase de Meta. */
  trasConfirmar?: (orderId: string) => Promise<void>;
  /** D-075: al recibir el pedido de contra entrega (antes del asesor): encola el Purchase de Meta. */
  alRecibir?: (orderId: string) => Promise<void>;
}

export type AccionCod = 'omitido' | 'pedido_no_encontrado' | 'confirmado_sin_abono' | 'enviado' | 'ya_enviado' | 'no_enviado' | 'reprogramado' | 'tope_alcanzado';

export interface ResultadoCod {
  accion: AccionCod;
  /** Con `reprogramado` de `cod.reenviar`: cuándo debe correr (fin del horario silencioso). */
  en?: Date;
}

const CLAVE = 'cobro_abono';
/** El mensaje ya no lleva link ni montos: una versión que los pida es la anterior a D-064 y no se envía. */
const VARIABLES_PERMITIDAS = new Set(['customer_first_name', 'order_number']);

function valores(p: PedidoCod): ValoresCobro {
  return {
    customer_first_name: p.contact_first_name.trim().split(/\s+/)[0] ?? p.contact_first_name,
    order_number: p.number,
    cod_deposit_amount: formatMoney(money(p.cod_deposit_amount, p.currency_code)),
    cod_collect_amount: formatMoney(money(p.cod_collect_amount, p.currency_code)),
    pay_link_expires_at: '-',
  };
}

function vigente(plantilla: PlantillaWhatsApp): boolean {
  return !plantilla.button_url && Object.values(plantilla.variables_map).every((v) => VARIABLES_PERMITIDAS.has(v));
}

/**
 * Envía el mensaje una sola vez por hora programada. Error reintentable → lanza (BullMQ reintenta y la fila `queued`
 * se reutiliza); error definitivo → fila `failed` y alerta.
 */
async function enviar(deps: DepsCod, p: PedidoCod, programadoPara: Date): Promise<'enviado' | 'ya_enviado' | 'no_enviado'> {
  const { fuente } = deps;
  const previos = await fuente.mensajes(p.id);
  if (previos.some((m) => m.template_key === CLAVE && m.scheduled_for?.getTime() === programadoPara.getTime() && m.status !== 'queued')) {
    return 'ya_enviado';
  }
  const creds = await fuente.credencialesWhatsApp(p.country_code);
  if (!creds) {
    await fuente.registrarAlerta(p.id, 'whatsapp_sin_credenciales', { plantilla: CLAVE });
    return 'no_enviado';
  }
  const plantilla = await fuente.plantillaActiva(p.country_code, CLAVE);
  if (!plantilla || !vigente(plantilla)) {
    await fuente.registrarAlerta(p.id, 'plantilla_no_activa', { plantilla: CLAVE });
    return 'no_enviado';
  }
  const msg = mensajePlantilla(plantilla, { to: p.contact_phone_e164, valores: valores(p), tokenBoton: '' });
  const id = await fuente.prepararMensaje({ order_id: p.id, template_id: plantilla.id, to_e164: p.contact_phone_e164, scheduled_for: programadoPara });
  try {
    const r = await deps.whatsapp(creds).enviarPlantilla(msg);
    await fuente.marcarMensaje(id, { status: 'sent', wa_message_id: r.wa_message_id, sent_at: (deps.ahora ?? (() => new Date()))() });
    return 'enviado';
  } catch (e) {
    if (e instanceof ErrorWhatsApp && !e.reintentable) {
      await fuente.marcarMensaje(id, { status: 'failed', error_code: e.metaCode ?? e.codigo, error_text: e.codigo });
      await fuente.registrarAlerta(p.id, 'whatsapp_fallido', { plantilla: CLAVE, codigo: e.metaCode ?? e.codigo });
      return 'no_enviado';
    }
    throw new ErrorReintentableCod(e instanceof ErrorWhatsApp ? e.codigo : 'whatsapp');
  }
}

export async function iniciarCod(orderId: string, deps: DepsCod): Promise<ResultadoCod> {
  const p = await deps.fuente.pedido(orderId);
  if (!p) return { accion: 'pedido_no_encontrado' };
  if (p.payment_method !== 'cod' || p.status !== 'esperando_abono') return { accion: 'omitido' };
  try {
    await deps.alRecibir?.(p.id);
  } catch (e) {
    console.error(`[cod] al recibir: ${e instanceof Error ? e.name : 'error'}`);
  }
  if (!(await deps.fuente.abonoRequerido(p.country_code))) {
    const sinAbono = await confirmarSinAbono(deps, p);
    if (sinAbono) return { accion: sinAbono };
  }
  return { accion: await enviar(deps, p, p.created_at) };
}

/**
 * D-069 (abono apagado en el país): confirma con abono 0 y encola la transportadora, sin mensaje de WhatsApp. Si la RPC
 * no confirma por falta de stock u otro motivo, deja una alerta y devuelve `null` para seguir el camino del asesor
 * (mensaje de D-064), salvo que el pedido ya haya cambiado de estado.
 */
async function confirmarSinAbono(deps: DepsCod, p: PedidoCod): Promise<AccionCod | null> {
  const r = await deps.fuente.confirmarSinAbono(p.id);
  if (!r.ok) {
    if (r.motivo === 'estado_cambiado') return 'omitido';
    await deps.fuente.registrarAlerta(p.id, 'sin_abono_no_confirmado', { motivo: r.motivo });
    return null;
  }
  try {
    await deps.trasConfirmar?.(p.id);
  } catch (e) {
    console.error(`[cod] tras confirmar sin abono: ${e instanceof Error ? e.name : 'error'}`);
  }
  // El pedido ya está en `abono_pagado`: un reintento del job lo vería como omitido. Si no se puede encolar, queda la
  // alerta y el botón «Reintentar envío» del panel.
  try {
    if (!deps.encolarTransportadora) throw new Error('sin_cola');
    await deps.encolarTransportadora(p.id);
  } catch (e) {
    await deps.fuente.registrarAlerta(p.id, 'transportadora_no_encolada', { motivo: e instanceof Error ? e.message.slice(0, 80) : 'error' });
  }
  return 'confirmado_sin_abono';
}

/**
 * `cod.reenviar`: vuelve a enviar el mensaje con `scheduled_for = solicitadoEn` (fila nueva; el reintento del mismo job
 * la reutiliza). Solo en `esperando_abono`; tope `country_settings.cod_resend_max`; en horario silencioso se mueve al fin.
 */
export async function reenviarCod(orderId: string, solicitadoEn: Date, deps: DepsCod): Promise<ResultadoCod> {
  const { fuente } = deps;
  const ahora = (deps.ahora ?? (() => new Date()))();
  const p = await fuente.pedido(orderId);
  if (!p) return { accion: 'pedido_no_encontrado' };
  if (p.payment_method !== 'cod' || p.status !== 'esperando_abono') return { accion: 'omitido' };
  const cfg = await fuente.config(p.country_code);
  if (!cfg) throw new ErrorReintentableCod('sin_config');

  const tope = await fuente.topeReenvios(p.country_code);
  if (tope === null) {
    await fuente.registrarAlerta(p.id, 'reenvio_sin_tope', { pais: p.country_code });
    return { accion: 'no_enviado' };
  }
  const previos = await fuente.mensajes(p.id);
  const reenvios = previos.filter((m) => {
    const t = m.scheduled_for?.getTime();
    return m.template_key === CLAVE && t !== undefined && t !== p.created_at.getTime() && t !== solicitadoEn.getTime();
  }).length;
  if (reenvios >= tope) {
    await fuente.registrarAlerta(p.id, 'reenvio_tope_alcanzado', { tope: String(tope) });
    return { accion: 'tope_alcanzado' };
  }
  if (enSilencio(ahora, cfg.silencio, cfg.zona)) return { accion: 'reprogramado', en: finDelSilencio(ahora, cfg.silencio, cfg.zona) };
  return { accion: await enviar(deps, p, solicitadoEn) };
}
