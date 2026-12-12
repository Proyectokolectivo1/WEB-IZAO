'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { clasesBoton } from '@izao/ui';
import { TC } from '@/lib/store/textos-checkout';

/** Crea la transacción de Sistecrédito (URL de un solo uso) y redirige. El token sale de la ruta del pedido. */
export function BotonSistecredito({ pais }: { pais: string }) {
  const { token } = useParams<{ token: string }>();
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  async function continuar() {
    setCargando(true);
    setError('');
    try {
      const res = await fetch('/api/checkout/pago', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ country: pais, token }),
      });
      const cuerpo = (await res.json()) as { checkout_url?: string; reason?: string };
      if (res.ok && cuerpo.checkout_url?.startsWith('https://')) {
        window.location.assign(cuerpo.checkout_url);
        return;
      }
      setError(TC.pedido.sistecredito.errores[cuerpo.reason ?? ''] ?? TC.pedido.sistecredito.error);
    } catch {
      setError(TC.pedido.sistecredito.error);
    }
    setCargando(false);
  }

  return (
    <div className="flex w-full flex-col items-start gap-2">
      <button type="button" onClick={continuar} disabled={cargando} className={clasesBoton({ tamano: 'lg' })}>
        {cargando ? TC.pedido.sistecredito.cargando : TC.pedido.sistecredito.boton}
      </button>
      {error ? (
        <p role="alert" className="max-w-xl text-[0.9375rem]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
