/**
 * Sonido de caja registradora («cha-ching») generado con Web Audio: sin archivos ni licencias.
 * El navegador solo deja sonar después de que la persona toque la página (`prepararSonido`).
 */
let contexto: AudioContext | null = null;

export function prepararSonido(): AudioContext | null {
  try {
    contexto ??= new AudioContext();
    if (contexto.state === 'suspended') void contexto.resume();
    return contexto;
  } catch {
    return null;
  }
}

export function sonidoListo(): boolean {
  return contexto?.state === 'running';
}

/** Golpe mecánico del cajón: ruido corto filtrado. */
function golpe(ctx: AudioContext, salida: AudioNode, t: number, volumen: number) {
  const muestras = Math.floor(ctx.sampleRate * 0.07);
  const buffer = ctx.createBuffer(1, muestras, ctx.sampleRate);
  const datos = buffer.getChannelData(0);
  for (let i = 0; i < muestras; i++) datos[i] = (Math.random() * 2 - 1) * (1 - i / muestras) ** 3;
  const fuente = ctx.createBufferSource();
  fuente.buffer = buffer;
  const filtro = ctx.createBiquadFilter();
  filtro.type = 'bandpass';
  filtro.frequency.value = 2200;
  const g = ctx.createGain();
  g.gain.value = volumen;
  fuente.connect(filtro).connect(g).connect(salida);
  fuente.start(t);
}

/** Campanazo metálico: varios parciales que se apagan. */
function campana(ctx: AudioContext, salida: AudioNode, t: number, base: number, volumen: number, duracion: number) {
  [1, 1.5, 2.01, 2.74].forEach((parcial, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = base * parcial;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volumen / (i + 1), t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duracion / (1 + i * 0.4));
    osc.connect(g).connect(salida);
    osc.start(t);
    osc.stop(t + duracion);
  });
}

export function sonarCaja(): void {
  const ctx = prepararSonido();
  if (!ctx) return;
  const salida = ctx.createDynamicsCompressor();
  salida.connect(ctx.destination);
  const t = ctx.currentTime + 0.02;
  golpe(ctx, salida, t, 0.9);
  golpe(ctx, salida, t + 0.09, 0.7);
  campana(ctx, salida, t + 0.17, 1318, 0.35, 0.5); // «cha»
  campana(ctx, salida, t + 0.29, 2093, 0.45, 1.4); // «ching»
}
