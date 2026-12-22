import Link from 'next/link';
import { Icono, clasesBoton } from '@izao/ui';
import { EventoCompra } from '../analitica/EventosPixel';
import type { PedidoPublico } from '@/lib/store/checkout-datos';
import { enlaceWhatsapp } from '@/lib/store/contacto';
import { formatearFecha, formatearPrecio } from '@/lib/store/pais';
import { TC } from '@/lib/store/textos-checkout';
import { T } from '@/lib/store/textos';
import { BotonSistecredito } from './BotonSistecredito';
import { RefrescarEstado } from './RefrescarEstado';
import { Totales, type FilaTotal } from './Totales';

/** D-075: pedidos que ya no cuentan como compra para Meta. */
const ESTADOS_ANULADOS = new Set(['cancelado', 'expirado', 'abandonado']);
const ESTADOS_EN_ESPERA = new Set(['pendiente_pago', 'esperando_abono', 'pago_rechazado']);

interface Props {
  pedido: PedidoPublico;
  whatsappAsesor: string | null;
  /** Valor de la fila «Envío» que define el panel (espacio `valor_envio`). */
  valorEnvio?: string;
  /** D-073: el país confirma la contra entrega con un asesor (interruptor del abono encendido), aunque el abono sea 0. */
  codConAsesor?: boolean;
}

/** Página de estado del pedido (`/{pais}/pedido/{public_token}`, §10.2): sin sesión, con línea de tiempo y pago pendiente. */
export function ConfirmacionPedido({ pedido, whatsappAsesor, valorEnvio, codConAsesor = true }: Props) {
  const pais = pedido.pais;
  const precio = (v: string | bigint) => formatearPrecio(v, pais);
  const fecha = (iso: string | null) => (iso ? formatearFecha(iso, pais, { dateStyle: 'long', timeStyle: 'short' }) : null);
  const esContraEntrega = pedido.metodo === 'cod';
  // D-069: con el abono apagado en el país el pedido se confirma solo; mientras tanto no se habla de asesor. Con el
  // asesor (D-073: abono encendido aunque sea 0) se muestra el texto de siempre.
  const sinAbono = esContraEntrega && pedido.estado === 'esperando_abono' && BigInt(pedido.abono) === 0n && !codConAsesor;
  const titulo = sinAbono ? TC.pedido.codSinAbono.titulo : (TC.pedido.titulos[pedido.estado] ?? TC.pedido.titulos.pendiente_pago);
  const texto = sinAbono ? TC.pedido.codSinAbono.texto : (TC.pedido.textos[pedido.estado] ?? '');

  const pasos = [
    { clave: 'recibido', etiqueta: TC.pedido.pasos.recibido, fecha: pedido.creado, hecho: true },
    { clave: 'pago', etiqueta: TC.pedido.pasos.pago, fecha: pedido.pagado, hecho: Boolean(pedido.pagado) },
    { clave: 'enviado', etiqueta: TC.pedido.pasos.enviado, fecha: pedido.enviado, hecho: Boolean(pedido.enviado) },
    { clave: 'entregado', etiqueta: TC.pedido.pasos.entregado, fecha: pedido.entregado, hecho: Boolean(pedido.entregado) },
  ];
  const actual = pasos.findLastIndex((p) => p.hecho);

  const filas: FilaTotal[] = [{ clave: 'sub', etiqueta: TC.resumen.subtotal, valor: precio(pedido.subtotal) }];
  if (BigInt(pedido.descuento) > 0n) filas.push({ clave: 'desc', etiqueta: TC.resumen.descuento, valor: `−${precio(pedido.descuento)}`, tono: 'positivo' });
  if (BigInt(pedido.recargo) > 0n) {
    filas.push({
      clave: 'rec',
      etiqueta: pedido.recargoPct ? TC.resumen.recargo(pedido.recargoPct.replace('.', ',')) : TC.resumen.subtotal,
      valor: precio(pedido.recargo),
    });
  }
  filas.push({ clave: 'envio', etiqueta: TC.resumen.envio, valor: valorEnvio ?? T.carrito.envioGratis });

  // D-079: el cliente confirma la contra entrega con un toque; no depende de que salga la plantilla ni de que lo busquen.
  const confirmaCod = esContraEntrega && pedido.estado === 'esperando_abono' && !sinAbono;
  const mensajeWa = (confirmaCod ? TC.pedido.whatsappConfirmar : TC.pedido.whatsappMensaje)(
    pedido.numero,
    pedido.lineas.map((l) => `• ${l.cantidad} × ${l.nombre}${l.presentacion ? ` (${l.presentacion})` : ''}`),
    precio(pedido.total),
  );
  const enlaceWa = enlaceWhatsapp(whatsappAsesor, mensajeWa);
  const textoVisible = confirmaCod && enlaceWa ? TC.pedido.confirmarTexto : texto;
  // Contra entrega se cierra por WhatsApp con un asesor (D-064): aquí no hay link de abono.
  // La URL de Sistecrédito es de un solo uso: su botón pide una nueva al pulsarlo (D-066).
  const conSistecredito = pedido.metodo === 'sistecredito' && (pedido.estado === 'pendiente_pago' || pedido.estado === 'pago_rechazado');
  const pago = pedido.pagoPendiente?.proposito === 'cod_deposit' || pedido.metodo === 'sistecredito' ? null : pedido.pagoPendiente;

  return (
    <article className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_26rem] lg:gap-16">
      <RefrescarEstado activo={ESTADOS_EN_ESPERA.has(pedido.estado)} />
      {/* Purchase del Pixel de Meta, una vez por pedido (§23.2): con el pago aprobado, o al hacer el pedido de contra
          entrega (D-075). Mismo eventID que el servidor. */}
      <EventoCompra
        pais={pais}
        pagado={(Boolean(pedido.pagado) || (esContraEntrega && !ESTADOS_ANULADOS.has(pedido.estado))) && !pedido.cancelado}
        compra={{ numero: pedido.numero, total: pedido.total, lineas: pedido.lineas.map((l) => ({ contentId: l.contentId, cantidad: l.cantidad, precio: l.precio })) }}
      />
      <div>
        <p className="etiqueta pb-3">{TC.pedido.numero(pedido.numero)}</p>
        <h1 className="text-4xl md:text-5xl">{titulo}</h1>
        {textoVisible ? <p className="max-w-xl pt-4 text-lg text-ink/90">{textoVisible}</p> : null}

        <div className="flex flex-wrap gap-3 pt-8">
          {pago ? (
            <a href={pago.url} className={clasesBoton({ tamano: 'lg' })}>
              {TC.pedido.continuarPago}
            </a>
          ) : null}
          {conSistecredito ? <BotonSistecredito pais={pais} /> : null}
          {(pedido.estado === 'pendiente_manual' || confirmaCod) && enlaceWa ? (
            <a href={enlaceWa} target="_blank" rel="noopener" className={clasesBoton({ tamano: 'lg' })}>
              <Icono nombre="chat" />
              {confirmaCod ? TC.pedido.confirmarWhatsapp : TC.pedido.abrirWhatsapp}
              <span className="solo-lectores"> {TC.checkout.terminos.nuevaPestana}</span>
            </a>
          ) : null}
          <Link href={`/${pais}/catalogo`} className={clasesBoton({ variante: 'secundario', tamano: 'lg' })}>
            {T.carrito.seguirComprando}
          </Link>
        </div>

        <section aria-labelledby="linea-tiempo" className="bloque-calido mt-12 p-5 sm:p-8">
          <h2 id="linea-tiempo" className="text-3xl">
            {TC.pedido.lineaTiempo}
          </h2>
          <ol className="mt-6 flex flex-col gap-0">
            {pasos.map((p, i) => (
              <li key={p.clave} aria-current={i === actual ? 'step' : undefined} className="flex gap-4">
                <div className="flex flex-col items-center">
                  <span
                    className={`flex size-8 shrink-0 items-center justify-center rounded-full border ${p.hecho ? 'border-ink bg-ink text-bg' : 'border-ink/25 bg-bg'}`}
                  >
                    {p.hecho ? <Icono nombre="check" tamano={16} /> : null}
                  </span>
                  {i < pasos.length - 1 ? <span className={`w-px grow ${pasos[i + 1]?.hecho ? 'bg-ink' : 'bg-ink/20'}`} style={{ minHeight: '2rem' }} /> : null}
                </div>
                <div className="pb-6">
                  <p className={p.hecho ? 'font-semibold' : 'text-ink/80'}>
                    {p.etiqueta}
                    {i === actual ? <span className="solo-lectores"> · {TC.pedido.pasoActual}</span> : null}
                  </p>
                  {p.fecha ? <p className="text-[0.875rem] text-ink/80">{fecha(p.fecha)}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <aside className="h-fit lg:sticky lg:top-28" aria-labelledby="resumen-pedido">
        <div className="bloque-calido-acento p-6 sombra-tierna sm:p-7">
          <p id="resumen-pedido" className="etiqueta pb-4">
            {TC.pedido.resumen}
          </p>
          <ul className="separador-blando border-b border-ink/12">
            {pedido.lineas.map((l, i) => (
              <li key={`${l.nombre}-${i}`} className="flex justify-between gap-4 py-3">
                <span className="min-w-0">
                  <span className="block font-display text-lg leading-tight">{l.nombre}</span>
                  <span className="text-[0.875rem] text-ink/80">
                    {[l.presentacion, TC.resumen.cantidad(l.cantidad)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-[0.9375rem] tabular-nums">{precio(BigInt(l.precio) * BigInt(l.cantidad))}</span>
              </li>
            ))}
          </ul>
          <div className="pt-4">
            <Totales filas={filas} total etiquetaTotal={TC.resumen.total} valorTotal={precio(pedido.total)} />
            {esContraEntrega ? (
              <dl className="mt-4 flex flex-col gap-2 border-t border-ink/12 pt-4 text-[0.9375rem]">
                {BigInt(pedido.abono) > 0n ? (
                  <div className="flex justify-between gap-4">
                    <dt>{TC.resumen.abono}</dt>
                    <dd className="tabular-nums">{precio(pedido.abono)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-4">
                  <dt>{TC.resumen.pagasAlRecibir}</dt>
                  <dd className="tabular-nums">{precio(pedido.recaudo)}</dd>
                </div>
              </dl>
            ) : null}
          </div>
          <div className="mt-6 border-t border-ink/12 pt-4 text-[0.9375rem]">
            <p className="etiqueta pb-2">{TC.pedido.entrega}</p>
            <p>{[pedido.direccion, pedido.ciudad, pedido.region].filter(Boolean).join(', ')}</p>
            <p className="etiqueta pb-2 pt-4">{TC.pedido.pago}</p>
            <p>{TC.pedido.metodo[pedido.metodo] ?? pedido.metodo}</p>
          </div>
        </div>
      </aside>
    </article>
  );
}
