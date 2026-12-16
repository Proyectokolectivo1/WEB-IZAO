import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { EventoInicioCheckout } from '@/components/store/analitica/EventosPixel';
import { ScriptBolsoVacio } from '@/components/store/checkout/ScriptBolsoVacio';
import { FormularioCheckout } from '@/components/store/checkout/FormularioCheckout';
import { EsqueletoCheckoutLleno } from '@/components/store/skeletons/Esqueletos';
import { configCheckout } from '@/lib/store/checkout-datos';
import { esPais } from '@/lib/store/pais';
import { TC } from '@/lib/store/textos-checkout';

type Props = { params: Promise<{ country: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { country } = await params;
  if (!esPais(country)) return {};
  return { title: TC.checkout.titulo, alternates: { canonical: `/${country}/checkout` }, robots: { index: false, follow: false } };
}

export default async function PaginaCheckout({ params }: Props) {
  const { country: pais } = await params;
  if (!esPais(pais)) notFound();
  const config = await configCheckout(pais);
  return (
    <div className="mx-auto w-full max-w-[96rem] px-4 pb-16 pt-6 sm:px-8 lg:pt-10">
      <header className="pb-5">
        <h1 className="text-3xl md:text-4xl">{TC.checkout.titulo}</h1>
      </header>
      <EventoInicioCheckout pais={pais} />
      <ScriptBolsoVacio />
      <FormularioCheckout config={config} esqueleto={<EsqueletoCheckoutLleno className="bolso-esqueleto" />} />
    </div>
  );
}
