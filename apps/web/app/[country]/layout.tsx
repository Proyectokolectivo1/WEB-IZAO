import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { MetaPixel } from '@/components/store/analitica/MetaPixel';
import { AvisoCookies } from '@/components/store/cookies/AvisoCookies';
import { CarritoProvider } from '@/components/store/carrito/CarritoProvider';
import { Footer } from '@/components/store/footer/Footer';
import { LimiteError } from '@/components/store/LimiteError';
import { Header } from '@/components/store/header/Header';
import { LanzadorIza } from '@/components/store/iza/LanzadorIza';
import { SelectorSede } from '@/components/store/sede/SelectorSede';
import { NavegacionPendiente } from '@/components/store/skeletons/NavegacionPendiente';
import { BotonWhatsapp } from '@/components/store/whatsapp/BotonWhatsapp';
import { pixelIdDePais } from '@/lib/store/analitica/pixel-id';
import { chatHabilitado } from '@/lib/store/chat/fuente-supabase';
import { enlaceBotonAsesor } from '@/lib/store/contacto';
import { tienda } from '@/lib/store/datos';
import { PAIS_POR_DEFECTO, esPais } from '@/lib/store/pais';
import { paisesVisibles } from '@/lib/store/visibilidad';
import { opcionesSede } from '@/lib/store/sede-opciones';
import { alternos } from '@/lib/store/seo';
import { textosSeo } from '@/lib/store/seo-textos';
import { textosEnvio } from '@/lib/store/envio';
import { temaDePais } from '@/lib/store/tema';
import { enlacePoliticaDatos, textosCookies } from '@/lib/store/textos-cookies';
import { TP } from '@/lib/store/textos-pais';

// Sin prerender en la compilación (no depende de la base); cada ruta se genera al pedirla y se cachea.
export const revalidate = 300;

export async function generateMetadata({ params }: { params: Promise<{ country: string }> }): Promise<Metadata> {
  const { country } = await params;
  if (!esPais(country)) return {};
  const repo = tienda();
  const [ajustes, espacios] = await Promise.all([repo.ajustes(country), repo.espacios(country).catch(() => [])]);
  return {
    title: { default: ajustes.nombreTienda, template: `%s · ${ajustes.nombreTienda}` },
    // Respaldo para toda página del país que no traiga su propia descripción (bolso, buscador, categorías…).
    description: textosSeo(country, espacios).inicioDescripcion,
    alternates: alternos(country, '/', await paisesVisibles()),
    openGraph: { siteName: ajustes.nombreTienda, locale: country === 'co' ? 'es_CO' : 'es_EC', type: 'website' },
  };
}

export default async function LayoutPais({ children, params }: { children: ReactNode; params: Promise<{ country: string }> }) {
  const { country: pais } = await params;
  if (!esPais(pais)) notFound();
  // D-074: país oculto en el panel (Pagos y países › Visible en la tienda): todas sus rutas llevan al país por defecto.
  const visibles = await paisesVisibles();
  if (!visibles.includes(pais)) redirect(`/${PAIS_POR_DEFECTO}`);

  const repo = tienda();
  const otro = pais === 'co' ? 'ec' : 'co';
  const [ajustes, anuncios, menu, populares, paginas, espacios, override, iza, espaciosOtro, pixelId] = await Promise.all([
    repo.ajustes(pais),
    repo.anuncios(pais),
    repo.menu(pais),
    repo.busquedasPopulares(pais),
    repo.paginas(pais),
    repo.espacios(pais),
    temaDePais(pais),
    chatHabilitado(),
    // Líneas de envío y de pago del otro país para la ventana de sede; si falla, las del seed.
    repo.espacios(otro).catch(() => []),
    // Pixel ID de Meta del país (solo el id público; null sin credencial activa).
    pixelIdDePais(pais),
  ]);
  const sede = opcionesSede(pais === 'co' ? { co: espacios, ec: espaciosOtro } : { co: espaciosOtro, ec: espacios }).filter((o) => visibles.includes(o.pais));

  // Nota y valor del envío editables en el panel (espacios `nota_envio` y `valor_envio`); sin ellos, los del seed.
  const envio = textosEnvio(espacios);

  // Botón flotante de WhatsApp: número y mensaje del país (panel › Pagos y países); sin número o apagado, no se muestra.
  const enlaceAsesor = enlaceBotonAsesor(ajustes, TP.asesor.mensajeDefecto);

  return (
    <div id="tema-pais" className={override ? `tema-pais bg-bg text-ink ${override.clasesFuentes}` : undefined}>
      {/* Primero en el documento: quien navega con teclado lo encuentra antes que el resto. No bloquea ni tapa nada. */}
      <AvisoCookies textos={textosCookies(espacios)} enlacePolitica={enlacePoliticaDatos(pais, paginas)} />
      {/* Opt-in: el Pixel solo arranca si la persona acepta el marketing en el aviso. */}
      <MetaPixel pixelId={pixelId} />
      {override ? <style dangerouslySetInnerHTML={{ __html: override.css }} /> : null}
      {override?.precarga.map((href) => <link key={href} rel="preload" as="font" type="font/woff2" href={href} crossOrigin="anonymous" />)}
      <CarritoProvider pais={pais} notaEnvio={envio.nota} valorEnvio={envio.valor}>
        <Header pais={pais} ajustes={ajustes} anuncios={anuncios} categorias={menu} populares={populares} variosPaises={visibles.length > 1} />
        <main id="contenido" tabIndex={-1} className="outline-none">
          <LimiteError pais={pais}>{children}</LimiteError>
        </main>
        {/* Esqueleto de destino en la navegación suave (cliente); `useSearchParams` exige el límite de Suspense. */}
        <Suspense fallback={null}>
          <NavegacionPendiente pais={pais} />
        </Suspense>
        <Footer pais={pais} ajustes={ajustes} paginas={paginas} espacios={espacios} paises={visibles} />
        {iza ? <LanzadorIza pais={pais} /> : null}
        {enlaceAsesor ? <BotonWhatsapp href={enlaceAsesor} etiqueta={TP.asesor.etiqueta} /> : null}
        {sede.length > 1 ? <SelectorSede pais={pais} opciones={sede} /> : null}
      </CarritoProvider>
      {/* Los diálogos se montan aquí para heredar el tema del país. */}
      <div id="izao-portal" />
    </div>
  );
}
