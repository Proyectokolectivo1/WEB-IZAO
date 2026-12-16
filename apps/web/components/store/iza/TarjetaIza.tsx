'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { IzaoImage, clasesBoton } from '@izao/ui';
import type { TarjetaChat } from '@/lib/store/chat/conversar';
import { TI } from '@/lib/store/chat/textos';
import type { CodigoPais } from '@/lib/store/types';
import { useCarritoAcciones } from '../carrito/CarritoProvider';

/**
 * Tarjeta de producto dentro del chat (§20.1): imagen, nombre, presentación y precio a la vista, «Comprar ahora» (agrega
 * al bolso y lleva directo al pago, para acortar la decisión), «Agregar al bolso» y «Ver detalle». El precio que se ve
 * es informativo: el servidor lo recalcula al crear el pedido.
 */
export function TarjetaIza({ tarjeta, pais, onNavegar }: { tarjeta: TarjetaChat; pais: CodigoPais; onNavegar: () => void }) {
  const { agregar } = useCarritoAcciones();
  const router = useRouter();
  const [agregado, setAgregado] = useState(false);
  const pago = `/${pais}/checkout`;

  const agregarUno = () => {
    if (!tarjeta.linea || agregado) return;
    agregar({ ...tarjeta.linea, cantidad: 1 }, { abrirBolso: false });
    setAgregado(true);
  };

  return (
    <li className="flex flex-col gap-3 rounded-card border border-line bg-bg p-3" data-testid="tarjeta-iza">
      <div className="flex gap-3">
        <Link href={tarjeta.url} onClick={onNavegar} className="w-24 shrink-0" tabIndex={-1} aria-hidden="true">
          <IzaoImage media={tarjeta.imagen} alt="" sizes="96px" redondeo="control" />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-display text-xl leading-tight">{tarjeta.nombre}</p>
          {tarjeta.presentacion ? <p className="text-[0.875rem] text-ink/80">{tarjeta.presentacion}</p> : null}
          <p className="text-lg font-semibold tabular-nums">{tarjeta.precio}</p>
          <Link href={tarjeta.url} onClick={onNavegar} className="text-[0.875rem] underline underline-offset-4">
            {TI.tarjeta.verDetalle}
            <span className="solo-lectores"> · {tarjeta.nombre}</span>
          </Link>
        </div>
      </div>
      {tarjeta.linea ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              agregarUno();
              onNavegar();
              router.push(pago);
            }}
            className={clasesBoton({ tamano: 'md', bloque: true })}
          >
            {TI.tarjeta.comprarAhora}
            <span className="solo-lectores"> · {tarjeta.nombre}</span>
          </button>
          {agregado ? (
            <Link href={pago} onClick={onNavegar} className={clasesBoton({ variante: 'secundario', tamano: 'sm', bloque: true })}>
              {TI.tarjeta.finalizar}
            </Link>
          ) : (
            <button type="button" onClick={agregarUno} className={clasesBoton({ variante: 'secundario', tamano: 'sm', bloque: true })}>
              {TI.tarjeta.comprar}
            </button>
          )}
        </div>
      ) : (
        <span className="text-[0.875rem] text-ink/80">{TI.tarjeta.agotado}</span>
      )}
    </li>
  );
}
