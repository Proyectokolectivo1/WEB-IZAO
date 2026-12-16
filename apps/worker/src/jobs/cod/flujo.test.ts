import { describe, expect, it } from 'vitest';
import type { OrderStatusEvent } from '@izao/core/order-state';
import { ErrorWhatsApp, PLANTILLAS_SEMILLA, type CredencialesWhatsApp } from '@izao/whatsapp';
import { crearWhatsAppMock } from '@izao/whatsapp/mock';
import type { FuenteCod, MensajeFila, PedidoCod } from './fuente.js';
import { ErrorReintentableCod, iniciarCod, reenviarCod } from './flujo.js';

const ORDER = '00000000-0000-4000-8000-0000000000aa';
const CREADO = new Date('2026-10-20T15:00:00.000Z'); // 10:00 en Bogotá
const WA: CredencialesWhatsApp = {
  phoneNumberId: '1234567890',
  wabaId: '9876543210',
  tokenAcceso: 'EAAG_x',
  appSecret: 's',
  tokenVerificacion: 'v',
  versionGraph: 'v26.0',
};

function escenario(o: { pedido?: Partial<PedidoCod>; sinPlantillas?: boolean; plantillaVieja?: boolean; sinWa?: boolean; ahora?: Date; tope?: number | null; sinAbono?: boolean; rpcSinAbono?: string } = {}) {
  const pedido: PedidoCod = {
    id: ORDER,
    number: 'IZ-CO-000123',
    public_token: 'tok_publico_abcdef',
    status: 'esperando_abono',
    country_code: 'CO',
    currency_code: 'COP',
    payment_method: 'cod',
    stock_state: 'reserved',
    cod_deposit_amount: 30_000n,
    cod_collect_amount: 219_900n,
    contact_first_name: 'Laura',
    contact_email: 'laura@example.com',
    contact_phone_e164: '+573001234567',
    created_at: CREADO,
    stock_reserved_until: null,
    ...o.pedido,
  };
  const mensajes: (MensajeFila & { to: string; error?: string })[] = [];
  const r = { eventos: [] as OrderStatusEvent[], alertas: [] as string[] };
  const wa = crearWhatsAppMock();
  const fuente: FuenteCod = {
    pedido: async (id) => (id === ORDER ? { ...pedido } : null),
    config: async () => ({ offsetsMinutos: [30, 300], silencio: { inicio: '21:00', fin: '07:00' }, zona: 'America/Bogota' }),
    credencialesWhatsApp: async () => (o.sinWa ? null : WA),
    credencialesWompi: async () => null,
    abonos: async () => [],
    reservarAbono: async () => ({ ok: false, motivo: 'duplicado' }),
    guardarLink: async () => {},
    payLink: async () => null,
    crearPayLink: async () => ({ ok: true }),
    plantillaActiva: async (_p, key) => {
      if (o.sinPlantillas) return null;
      const s = PLANTILLAS_SEMILLA.find((x) => x.key === key)!;
      const vieja = o.plantillaVieja ? { body_text: 'Hola {{1}}, paga aquí: {{2}}. Gracias.', variables_map: { '1': 'customer_first_name', '2': 'pay_link_url' } } : {};
      return { ...s, ...vieja, id: `tpl-${key}`, meta_template_name: 'izao_confirmacion_envio' };
    },
    mensajes: async () => mensajes.map((m) => ({ ...m })),
    prepararMensaje: async (m) => {
      const key = m.template_id.replace(/^tpl-/, '');
      const previo = mensajes.find((x) => x.template_key === key && x.scheduled_for?.getTime() === m.scheduled_for.getTime());
      if (previo) return previo.id;
      const id = `msg-${mensajes.length + 1}`;
      mensajes.push({ id, template_key: key, scheduled_for: m.scheduled_for, status: 'queued', wa_message_id: null, to: m.to_e164 });
      return id;
    },
    marcarMensaje: async (id, x) => {
      const m = mensajes.find((y) => y.id === id)!;
      m.status = x.status;
      if (x.status === 'sent') m.wa_message_id = x.wa_message_id;
      else m.error = x.error_code;
    },
    aplicarTransicion: async (_id, ev) => {
      if (pedido.status !== ev.from_status) return false;
      pedido.status = ev.to_status;
      r.eventos.push(ev);
      return true;
    },
    liberarStock: async () => ({ ok: true, estado: 'released' }),
    liberarCanje: async () => ({ ok: true }),
    registrarAlerta: async (_id, motivo) => {
      r.alertas.push(motivo);
    },
    topeReenvios: async () => (o.tope === undefined ? 2 : o.tope),
    abonoRequerido: async () => !o.sinAbono,
    confirmarSinAbono: async () => {
      if (o.rpcSinAbono) return { ok: false, motivo: o.rpcSinAbono };
      if (pedido.status !== 'esperando_abono') return { ok: false, motivo: 'estado_cambiado' };
      pedido.status = 'abono_pagado';
      pedido.cod_deposit_amount = 0n;
      return { ok: true };
    },
  };
  const ahora = o.ahora ?? new Date(CREADO.getTime() + 5_000);
  const deps = { fuente, whatsapp: () => wa, ahora: () => ahora };
  return { pedido, mensajes, r, wa, deps };
}

describe('cod.iniciar con el abono apagado (D-069)', () => {
  it('confirma sin abono, encola la transportadora y no envía WhatsApp; repetir no hace nada', async () => {
    const s = escenario({ sinAbono: true });
    const encolados: string[] = [];
    const tras: string[] = [];
    const deps = { ...s.deps, encolarTransportadora: async (id: string) => void encolados.push(id), trasConfirmar: async (id: string) => void tras.push(id) };
    expect((await iniciarCod(ORDER, deps)).accion).toBe('confirmado_sin_abono');
    expect(s.pedido.status).toBe('abono_pagado');
    expect(encolados).toEqual([ORDER]);
    expect(tras).toEqual([ORDER]);
    expect(s.wa.enviados).toHaveLength(0);
    expect((await iniciarCod(ORDER, deps)).accion).toBe('omitido');
    expect(encolados).toHaveLength(1);
  });

  it('D-075: avisa al recibir el pedido (Purchase de Meta) aunque falle, y no al repetir', async () => {
    const s = escenario({});
    const recibidos: string[] = [];
    const deps = { ...s.deps, alRecibir: async (id: string) => { recibidos.push(id); throw new Error('redis'); } };
    expect((await iniciarCod(ORDER, deps)).accion).toBe('enviado');
    expect(recibidos).toEqual([ORDER]);
  });

  it('sin stock: alerta y sigue el camino del asesor (mensaje de WhatsApp)', async () => {
    const s = escenario({ sinAbono: true, rpcSinAbono: 'sin_stock' });
    expect((await iniciarCod(ORDER, s.deps)).accion).toBe('enviado');
    expect(s.r.alertas).toEqual(['sin_abono_no_confirmado']);
  });

  it('si no se puede encolar la transportadora queda confirmado con alerta', async () => {
    const s = escenario({ sinAbono: true });
    const deps = { ...s.deps, encolarTransportadora: async () => { throw new Error('redis'); } };
    expect((await iniciarCod(ORDER, deps)).accion).toBe('confirmado_sin_abono');
    expect(s.r.alertas).toEqual(['transportadora_no_encolada']);
  });
});

describe('cod.iniciar: solo el mensaje de confirmación (D-064)', () => {
  it('envía una vez el texto con el nombre; repetir no reenvía', async () => {
    const s = escenario();
    expect((await iniciarCod(ORDER, s.deps)).accion).toBe('enviado');
    expect((await iniciarCod(ORDER, s.deps)).accion).toBe('ya_enviado');
    expect(s.wa.enviados).toHaveLength(1);
    const m = s.wa.enviados[0]!;
    expect(m.to).toBe('573001234567');
    expect(m.template.components).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'Laura' }] }]);
    expect(s.r.eventos).toEqual([]);
  });

  it('sin plantilla, con la plantilla anterior (pide link) o sin credenciales: alerta y no envía', async () => {
    for (const [o, motivo] of [
      [{ sinPlantillas: true }, 'plantilla_no_activa'],
      [{ plantillaVieja: true }, 'plantilla_no_activa'],
      [{ sinWa: true }, 'whatsapp_sin_credenciales'],
    ] as const) {
      const s = escenario(o);
      expect((await iniciarCod(ORDER, s.deps)).accion).toBe('no_enviado');
      expect(s.wa.enviados).toHaveLength(0);
      expect(s.r.alertas).toEqual([motivo]);
    }
  });

  it('pedido que ya no espera confirmación o no es contra entrega: no hace nada', async () => {
    for (const pedido of [{ status: 'abono_pagado' as const }, { payment_method: 'wompi' }]) {
      const s = escenario({ pedido });
      expect((await iniciarCod(ORDER, s.deps)).accion).toBe('omitido');
      expect(s.wa.enviados).toHaveLength(0);
    }
  });

  it('fallo definitivo de WhatsApp: mensaje failed y alerta; límite de tasa: reintentable', async () => {
    const s = escenario();
    s.wa.enviarPlantilla = async () => {
      throw new ErrorWhatsApp('NUMERO_SIN_WHATSAPP' as never, false);
    };
    expect((await iniciarCod(ORDER, s.deps)).accion).toBe('no_enviado');
    expect(s.mensajes[0]!.status).toBe('failed');
    expect(s.r.alertas).toEqual(['whatsapp_fallido']);
    const t = escenario();
    t.wa.enviarPlantilla = async () => {
      throw new ErrorWhatsApp('LIMITE' as never, true);
    };
    await expect(iniciarCod(ORDER, t.deps)).rejects.toBeInstanceOf(ErrorReintentableCod);
    expect(t.mensajes[0]!.status).toBe('queued');
  });
});

describe('cod.reenviar: "Reenviar mensaje" del panel', () => {
  const PEDIDO = new Date('2026-10-20T16:00:00.000Z');

  it('envía una fila nueva por solicitud y respeta el tope', async () => {
    const s = escenario({ ahora: PEDIDO, tope: 1 });
    expect((await reenviarCod(ORDER, PEDIDO, s.deps)).accion).toBe('enviado');
    expect((await reenviarCod(ORDER, PEDIDO, s.deps)).accion).toBe('ya_enviado');
    expect((await reenviarCod(ORDER, new Date(PEDIDO.getTime() + 60_000), s.deps)).accion).toBe('tope_alcanzado');
    expect(s.wa.enviados).toHaveLength(1);
  });

  it('sin tope configurado alerta; en horario silencioso se reprograma al fin', async () => {
    const s = escenario({ ahora: PEDIDO, tope: null });
    expect((await reenviarCod(ORDER, PEDIDO, s.deps)).accion).toBe('no_enviado');
    expect(s.r.alertas).toEqual(['reenvio_sin_tope']);
    const noche = new Date('2026-10-21T03:30:00.000Z');
    const t = escenario({ ahora: noche });
    expect(await reenviarCod(ORDER, noche, t.deps)).toEqual({ accion: 'reprogramado', en: new Date('2026-10-21T12:00:00.000Z') });
    expect(t.wa.enviados).toHaveLength(0);
  });
});
