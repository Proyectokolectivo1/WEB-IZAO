/**
 * Un turno de conversación con Iza (§20.2, §20.5): arma el prompt, llama al modelo con streaming, ejecuta las
 * herramientas (máximo 4 rondas) y convierte los marcadores `[[producto:slug]]` en tarjetas validadas contra el catálogo
 * del país. Todo entra por `DepsConversar`; aquí no hay red, base ni Next, así que se prueba con proveedores falsos.
 *
 * Presupuesto: el nivel (`normal | degradado`) decide el modelo; el costo de cada llamada es el que informa el proveedor o,
 * si falta, la estimación por tokens (`estimarCostoMicros`), y se suma al total del turno.
 */
import type { LineaCarrito } from '../carrito/logica';
import { DatosPermitidos, pideDatoComercial, pideProductos } from './cifras';
import { envolverResultado } from './datos-seguros';
import { clasificarEntrada, type ClasificacionEntrada } from './entrada-segura';
import { MENSAJE_CATALOGO, MENSAJE_RECHAZO, FiltroSalida } from './filtro-salida';
import {
  DEFINICIONES,
  MAX_ITERACIONES_HERRAMIENTAS,
  MAX_LLAMADAS_POR_TURNO,
  MAX_PRODUCTOS_POR_TURNO,
  ejecutarHerramienta,
  type DepsHerramientas,
  type ResultadoHerramienta,
} from './herramientas';
import { describirFallo, type FalloProveedor, type LLMProvider, type MensajeLLM, type TurnoGuardado } from './llm';
import { FiltroMarcadores } from './marcadores';
import { elegirModelo, estimarCostoMicros, type NivelPresupuesto, type PreciosModelo } from './presupuesto';
import { construirPrompt, textoReservado, type ContextoPrompt } from './prompt';

export const MAX_TARJETAS_POR_RESPUESTA = 3;

export interface TarjetaChat {
  slug: string;
  nombre: string;
  presentacion: string | null;
  /** Precio del país ya formateado. */
  precio: string;
  disponible: boolean;
  url: string;
  /** Miniatura (solo lo necesario para pintarla). */
  imagen: Omit<NonNullable<LineaCarrito['imagen']>, never> | null;
  /** Línea lista para el bolso (variante por defecto con existencias); `null` si está agotado. */
  linea: Omit<LineaCarrito, 'cantidad'> | null;
}

export type EventoChat =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'tarjeta'; tarjeta: TarjetaChat }
  /** Enlace de WhatsApp del asesor: se ofrece cuando se reemplazó una frase por la regla 7. */
  | { tipo: 'asesor'; enlace: string }
  | { tipo: 'fin' }
  | { tipo: 'error'; codigo: 'proveedor' | 'sin_modelo' };

export interface ResultadoTurno {
  modelo: string;
  tokensIn: number;
  tokensOut: number;
  costoMicros: bigint;
  texto: string;
  herramientas: { nombre: string; argumentos: string }[];
  /** El mensaje se rechazó antes de llamar al modelo (intento de manipulación o de scraping): tipo del intento. */
  bloqueado?: string;
  /** Avisos de seguridad del turno (salida reemplazada, inyección indirecta…), sin contenido de la conversación. */
  motivos?: string[];
}

export interface DepsConversar {
  proveedor: LLMProvider;
  herramientas: DepsHerramientas;
  /** Tarjeta del producto si existe y es visible en el país; `null` si no (el marcador se descarta). */
  tarjeta(slug: string): Promise<TarjetaChat | null>;
  precios: PreciosModelo;
  /** Se llama una vez por turno, al terminar (con o sin error del proveedor tras haber gastado). */
  registrar(r: ResultadoTurno): Promise<void>;
  /** Cada fallo del proveedor (estado HTTP, código y mensaje corto, sin secretos) para el registro del servidor. */
  fallo?(f: FalloProveedor & { modelo: string; reintenta: boolean }): void;
  /** Avisos de seguridad del turno (códigos como `entrada_prompt`, `cifra_monto`, `inyeccion_indirecta`); sin PII. */
  alerta?(motivos: string[]): void | Promise<void>;
}

/** Con una llave inválida o sin permiso el modelo de respaldo falla igual: no se gasta otra llamada. */
const SIN_RESPALDO = new Set([401, 403]);

export interface EntradaTurno {
  nivel: NivelPresupuesto;
  modeloPrimario: string | null;
  modeloRespaldo: string | null;
  maxTokens: number;
  contexto: ContextoPrompt;
  /** Últimos turnos ya recortados (solo `user` y `assistant`). */
  historial: TurnoGuardado[];
  mensaje: string;
  senal?: AbortSignal;
  /** Resultado de `clasificarEntrada` si el llamador ya la calculó (el endpoint la usa para limitar abusos). */
  clasificacion?: ClasificacionEntrada;
  /** Marca interna del prompt (detección de fugas). */
  canario?: string;
  /** Hosts propios permitidos en enlaces de la respuesta (el sitio y `wa.me`). */
  hostsPropios?: string[];
}

export async function* conversar(deps: DepsConversar, e: EntradaTurno): AsyncGenerator<EventoChat> {
  // Intentos de manipulación o de scraping: respuesta fija y cortés, sin gastar una llamada al modelo.
  const clase = e.clasificacion ?? clasificarEntrada(e.mensaje);
  if (clase.accion === 'rechazar') {
    const texto = clase.tipo === 'scraping' ? MENSAJE_CATALOGO : MENSAJE_RECHAZO;
    yield { tipo: 'texto', texto };
    await deps.alerta?.([`entrada_${clase.tipo}`]);
    await deps.registrar({
      modelo: 'seguridad',
      tokensIn: 0,
      tokensOut: 0,
      costoMicros: 0n,
      texto,
      herramientas: [{ nombre: 'seguridad', argumentos: JSON.stringify({ tipo: clase.tipo }) }],
      bloqueado: clase.tipo,
      motivos: [`entrada_${clase.tipo}`],
    });
    yield { tipo: 'fin' };
    return;
  }

  let modelo = elegirModelo(e.nivel, e.modeloPrimario, e.modeloRespaldo);
  if (!modelo) {
    yield { tipo: 'error', codigo: 'sin_modelo' };
    return;
  }

  const mensajes: MensajeLLM[] = [{ role: 'system', content: construirPrompt(e.contexto) }, ...e.historial, { role: 'user', content: e.mensaje }];
  const filtro = new FiltroMarcadores();
  // Datos que respaldan cada cifra: lo que devuelven las herramientas en ESTE turno y el mapa de la tienda del país.
  const datos = new DatosPermitidos();
  if (e.contexto.mapa) datos.agregarTexto(e.contexto.mapa);
  for (const h of e.historial) if (h.role === 'user') datos.agregarMensajeUsuario(h.content);
  datos.agregarMensajeUsuario(e.mensaje);
  const salida = new FiltroSalida(datos, { reservado: textoReservado(e.contexto), canario: e.canario ?? '', hostsPropios: e.hostsPropios ?? [] });
  const avisosHerramientas = new Set<string>();
  const slugsConocidos: string[] = [];
  let llamadasTurno = 0;
  let productosTurno = 0;
  let forzar = pideDatoComercial(e.mensaje) || pideProductos(e.mensaje, e.historial);
  const tarjetasEnviadas = new Set<string>();
  const descartados = new Set<string>();
  const herramientasUsadas: ResultadoTurno['herramientas'] = [];
  let textoFinal = '';
  let tokensIn = 0;
  let tokensOut = 0;
  let costo = 0n;
  let huboSalida = false;
  let fallido = false;

  async function* emitir(contenido: { texto: string; slugs: string[] }, cierre = false): AsyncGenerator<EventoChat> {
    // Lo que ve la persona pasa por el filtro determinista (fuga, regla 7, cifras) antes de salir, por oraciones completas.
    const texto = salida.empujar(contenido.texto) + (cierre ? salida.cerrar() : '');
    if (texto) {
      textoFinal += texto;
      huboSalida = true;
      yield { tipo: 'texto', texto };
    }
    for (const slug of contenido.slugs) {
      if (tarjetasEnviadas.has(slug) || descartados.has(slug) || tarjetasEnviadas.size >= MAX_TARJETAS_POR_RESPUESTA) continue;
      // Un slug que el catálogo del país no reconoce se elimina sin avisar.
      const t = await deps.tarjeta(slug);
      if (!t) descartados.add(slug);
      if (t) {
        tarjetasEnviadas.add(slug);
        huboSalida = true;
        yield { tipo: 'tarjeta', tarjeta: t };
      }
    }
  }

  for (let ronda = 0; ronda <= MAX_ITERACIONES_HERRAMIENTAS; ronda++) {
    const permitirHerramientas = ronda < MAX_ITERACIONES_HERRAMIENTAS;
    let llamadas: { id: string; nombre: string; argumentos: string }[] = [];
    let textoRonda = '';
    let caracteresRonda = 0;
    try {
      for await (const ev of deps.proveedor.completar({
        modelo,
        mensajes,
        herramientas: permitirHerramientas ? DEFINICIONES : [],
        maxTokens: e.maxTokens,
        // Preguntas de precio, envío, pago o existencias: la primera ronda debe consultar una herramienta.
        ...(forzar && ronda === 0 && permitirHerramientas ? { herramientaObligatoria: true } : {}),
        ...(e.senal ? { senal: e.senal } : {}),
      })) {
        if (ev.tipo === 'texto') {
          textoRonda += ev.delta;
          caracteresRonda += ev.delta.length;
          yield* emitir(filtro.empujar(ev.delta));
        } else if (ev.tipo === 'herramientas') {
          llamadas = ev.llamadas;
        } else {
          tokensIn += ev.uso.tokensIn;
          tokensOut += ev.uso.tokensOut;
          costo += ev.uso.costoMicros ?? estimarCostoMicros(ev.uso.tokensIn, ev.uso.tokensOut, deps.precios);
        }
      }
    } catch (err) {
      const info = describirFallo(err);
      // Algunos modelos no aceptan `tool_choice: required`: se reintenta una vez sin forzarlo.
      if (forzar && ronda === 0 && info.estado === 400) {
        forzar = false;
        ronda--;
        continue;
      }
      // OpenRouter solo informa el uso en el último chunk: si la llamada se corta o se aborta, el costo de lo que ya se
      // procesó se estima por caracteres (≈ 4 por token, redondeando hacia arriba) para que el presupuesto no lo pierda.
      const caracteresPrompt = JSON.stringify(mensajes).length + JSON.stringify(DEFINICIONES).length;
      const tIn = Math.ceil(caracteresPrompt / 4);
      const tOut = Math.ceil(caracteresRonda / 4);
      tokensIn += tIn;
      tokensOut += tOut;
      costo += estimarCostoMicros(tIn, tOut, deps.precios);
      // Si falló antes de decir nada y hay otro modelo, se reintenta una vez con el de respaldo.
      const alterno = e.modeloRespaldo?.trim();
      const reintenta = !huboSalida && !fallido && !e.senal?.aborted && !!alterno && alterno !== modelo && !(info.estado !== null && SIN_RESPALDO.has(info.estado));
      deps.fallo?.({ ...info, modelo, reintenta });
      if (reintenta && alterno) {
        fallido = true;
        modelo = alterno;
        ronda--;
        continue;
      }
      yield { tipo: 'error', codigo: 'proveedor' };
      await deps.registrar({ modelo, tokensIn, tokensOut, costoMicros: costo, texto: textoFinal, herramientas: herramientasUsadas });
      return;
    }

    if (llamadas.length === 0 || !permitirHerramientas) break;
    yield* emitir(filtro.cerrar());
    mensajes.push({ role: 'assistant', content: textoRonda || null, llamadas });
    for (const l of llamadas) {
      herramientasUsadas.push({ nombre: l.nombre.slice(0, 40), argumentos: l.argumentos.slice(0, 500) });
      let r: ResultadoHerramienta;
      if (llamadasTurno >= MAX_LLAMADAS_POR_TURNO || (l.nombre === 'buscar_productos' && productosTurno >= MAX_PRODUCTOS_POR_TURNO)) {
        // Tope anti-scraping por turno: no se ejecuta, el modelo recibe un aviso.
        r = { resultado: { error: 'Límite de consultas de esta respuesta alcanzado. Responde con lo que ya tienes u ofrece un asesor.' }, slugs: [] };
        avisosHerramientas.add('tope_consultas');
      } else {
        llamadasTurno++;
        r = await ejecutarHerramienta(deps.herramientas, l.nombre, l.argumentos);
        if (l.nombre === 'buscar_productos') productosTurno += r.slugs.length;
      }
      datos.agregarResultado(r.resultado);
      for (const a of r.alertas ?? []) avisosHerramientas.add(a);
      slugsConocidos.push(...r.slugs);
      mensajes.push({ role: 'tool', llamadaId: l.id, content: envolverResultado(l.nombre, r.resultado) });
    }
  }

  yield* emitir(filtro.cerrar(), true);
  // Una cifra sin respaldo se reemplazó: la persona ve la tarjeta del producto (precio real del servidor y enlace a la ficha).
  if (salida.huboCifraSinRespaldo && tarjetasEnviadas.size === 0) {
    const slug = slugsConocidos[0] ?? e.contexto.producto?.slug;
    const t = slug ? await deps.tarjeta(slug) : null;
    if (t) {
      tarjetasEnviadas.add(t.slug);
      yield { tipo: 'tarjeta', tarjeta: t };
    }
  }
  // Iza va al grano: si consultó el catálogo y la respuesta salió sin ninguna tarjeta válida (el modelo no puso marcador
  // o inventó el slug), se muestran los primeros productos que sí devolvió la búsqueda.
  if (tarjetasEnviadas.size === 0 && slugsConocidos.length > 0 && herramientasUsadas.some((h) => h.nombre === 'buscar_productos')) {
    for (const slug of [...new Set(slugsConocidos)]) {
      if (tarjetasEnviadas.size >= 2) break;
      const t = await deps.tarjeta(slug);
      if (t) {
        tarjetasEnviadas.add(t.slug);
        yield { tipo: 'tarjeta', tarjeta: t };
      }
    }
  }
  if (salida.derivarAsesor) {
    const motivo = salida.huboRegla7 ? 'consulta sobre originalidad, autenticidad o marcas' : 'dato de precio, plazo o condición sin confirmar';
    herramientasUsadas.push({ nombre: 'contactar_asesor', argumentos: JSON.stringify({ motivo: salida.huboRegla7 ? 'regla 7: originalidad o marcas' : 'cifra sin respaldo' }) });
    const r = await ejecutarHerramienta(deps.herramientas, 'contactar_asesor', JSON.stringify({ motivo }));
    const enlace = (r.resultado as { enlace_whatsapp?: string }).enlace_whatsapp;
    if (enlace) yield { tipo: 'asesor', enlace };
  }
  const motivos = [...new Set<string>([...salida.motivos, ...avisosHerramientas])];
  if (motivos.length > 0) await deps.alerta?.(motivos);
  await deps.registrar({ modelo, tokensIn, tokensOut, costoMicros: costo, texto: textoFinal.trim(), herramientas: herramientasUsadas, ...(motivos.length > 0 ? { motivos } : {}) });
  yield { tipo: 'fin' };
}
