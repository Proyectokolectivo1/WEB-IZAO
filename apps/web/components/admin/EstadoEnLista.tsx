'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { cambiarEstado, cancelarPedido, confirmarAbono, marcarPagado, recuperarContraEntrega } from '@/app/admin/(panel)/pedidos/acciones';
import type { OpcionEstado } from '@/lib/admin/pedidos/opciones-estado';

/**
 * Estado del pedido en la lista: la pastilla abre un cuadro para cambiarlo (elegir, completar el dato y confirmar).
 * Usa las mismas acciones del detalle: permisos, validación y auditoría viven en el servidor.
 */
export function EstadoEnLista({
  id,
  numero,
  etiqueta,
  tono,
  opciones,
}: {
  id: string;
  numero: string;
  etiqueta: string;
  tono: string;
  opciones: OpcionEstado[];
}) {
  const router = useRouter();
  const titulo = useId();
  const cuadro = useRef<HTMLDialogElement>(null);
  const [valor, setValor] = useState('');
  const [dato, setDato] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const opcion = opciones.find((o) => o.valor === valor);

  const pastilla = (
    <>
      <span className="ped-punto" aria-hidden="true" />
      {etiqueta}
    </>
  );
  if (opciones.length === 0) return <span className={`ped-estado ped-tono-${tono}`}>{pastilla}</span>;

  const elegir = (v: string) => {
    setValor(v);
    setDato('');
    setError(null);
  };

  function confirmar(e: React.FormEvent) {
    e.preventDefault();
    iniciar(async () => {
      const r =
        valor === 'confirmar_abono'
          ? await confirmarAbono(id, dato, '')
          : valor === 'confirmar_sin_abono'
            ? await confirmarAbono(id, '0', '')
            : valor === 'recuperar_contra_entrega'
              ? await recuperarContraEntrega(id)
              : valor === 'marcar_pagado'
              ? await marcarPagado(id, dato)
              : valor === 'cancelar'
                ? await cancelarPedido(id, dato)
                : await cambiarEstado(id, valor, dato);
      if (!r.ok) {
        setError(r.mensaje ?? 'No se pudo cambiar el estado.');
        return;
      }
      setHecho(r.mensaje ?? 'Listo.');
      cuadro.current?.close();
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        className={`ped-estado ped-estado-boton ped-tono-${tono}`}
        aria-haspopup="dialog"
        aria-label={`${etiqueta}. Cambiar estado de ${numero}`}
        onClick={() => {
          elegir('');
          setHecho(null);
          cuadro.current?.showModal();
        }}
      >
        {pastilla}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {hecho ? (
        <span className="ped-nota" role="status">
          {hecho}
        </span>
      ) : null}

      <dialog ref={cuadro} className="ped-cuadro" aria-labelledby={titulo} onClick={(e) => e.target === e.currentTarget && !pendiente && e.currentTarget.close()}>
        <div className="ped-cuadro-cuerpo">
          <header className="ped-cuadro-cabecera">
            <div>
              <h2 id={titulo}>Cambiar estado</h2>
              <p className="adm-suave adm-chico">
                {numero} · ahora: {etiqueta}
              </p>
            </div>
            <button type="button" className="ped-cerrar" aria-label="Cerrar" disabled={pendiente} onClick={() => cuadro.current?.close()}>
              ×
            </button>
          </header>

          {opcion ? (
            <form className="ped-paso" onSubmit={confirmar}>
              <p className="ped-destino">{opcion.etiqueta}</p>
              <p className="adm-suave adm-chico">{opcion.aviso}</p>
              {opcion.campo ? (
                <label className="adm-campo">
                  <span className="adm-etiqueta">{opcion.campo}</span>
                  <input className="adm-input" value={dato} required maxLength={200} autoFocus onChange={(e) => setDato(e.target.value)} autoComplete="off" />
                </label>
              ) : null}
              {error ? (
                <p className="adm-alerta" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="ped-botones">
                <button type="button" className="adm-boton adm-boton-secundario" disabled={pendiente} onClick={() => elegir('')}>
                  Atrás
                </button>
                <button type="submit" className={`adm-boton${opcion.valor === 'cancelar' ? ' ped-boton-peligro' : ''}`} disabled={pendiente}>
                  {pendiente ? 'Guardando…' : 'Confirmar cambio'}
                </button>
              </div>
            </form>
          ) : (
            <ul className="ped-opciones">
              {opciones.map((o) => (
                <li key={o.valor}>
                  <button type="button" className={`ped-opcion${o.valor === 'cancelar' ? ' ped-opcion-peligro' : ''}`} onClick={() => elegir(o.valor)}>
                    <span>
                      <strong>{o.etiqueta}</strong>
                      <small>{o.aviso}</small>
                    </span>
                    <span aria-hidden="true">›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>
    </>
  );
}
