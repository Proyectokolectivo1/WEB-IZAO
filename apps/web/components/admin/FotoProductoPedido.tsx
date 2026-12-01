'use client';

import { useRef } from 'react';

/** Miniatura del producto en el detalle del pedido; al tocarla se abre en grande en una ventana emergente. */
export function FotoProductoPedido({ miniatura, grande, nombre }: { miniatura: string; grande: string; nombre: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="adm-ped-foto-boton" onClick={() => ref.current?.showModal()} aria-label={`Ver ${nombre} en grande`}>
        <img className="adm-ped-foto" src={`/media/${miniatura}`} alt="" loading="lazy" width={56} height={56} />
      </button>
      <dialog
        ref={ref}
        className="adm-ped-visor"
        aria-label={nombre}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
      >
        <img className="adm-ped-visor-img" src={`/media/${grande}`} alt={nombre} />
        <p className="adm-ped-visor-pie">{nombre}</p>
        <button type="button" className="adm-ped-visor-cerrar" onClick={() => ref.current?.close()}>
          Cerrar
        </button>
      </dialog>
    </>
  );
}
