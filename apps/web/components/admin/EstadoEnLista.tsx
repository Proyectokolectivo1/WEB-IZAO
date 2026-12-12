'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { cambiarEstado, cancelarPedido, confirmarAbono, marcarPagado } from '@/app/admin/(panel)/pedidos/acciones';
import type { OpcionEstado } from '@/lib/admin/pedidos/opciones-estado';

/**
 * Cambio de estado desde la lista de pedidos. Usa las mismas acciones del detalle (permisos, validación y auditoría
 * en el servidor): elegir, completar el dato que pida y confirmar.
 */
export function EstadoEnLista({ id, numero, opciones }: { id: string; numero: string; opciones: OpcionEstado[] }) {
  const router = useRouter();
  const [valor, setValor] = useState('');
  const [dato, setDato] = useState('');
  const [aviso, setAviso] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [pendiente, iniciar] = useTransition();
  const opcion = opciones.find((o) => o.valor === valor);

  const elegir = (v: string) => {
    setValor(v);
    setDato('');
    setAviso(null);
  };

  function confirmar() {
    iniciar(async () => {
      const r =
        valor === 'confirmar_abono'
          ? await confirmarAbono(id, dato, '')
          : valor === 'confirmar_sin_abono'
            ? await confirmarAbono(id, '0', '')
            : valor === 'marcar_pagado'
              ? await marcarPagado(id, dato)
              : valor === 'cancelar'
                ? await cancelarPedido(id, dato)
                : await cambiarEstado(id, valor, dato);
      setAviso({ ok: r.ok, mensaje: r.mensaje ?? (r.ok ? 'Listo.' : 'No se pudo cambiar el estado.') });
      if (r.ok) {
        setValor('');
        router.refresh();
      }
    });
  }

  return (
    <div className="adm-estado-lista">
      {opciones.length > 0 ? (
        <select className="adm-input" aria-label={`Cambiar estado de ${numero}`} value={valor} disabled={pendiente} onChange={(e) => elegir(e.target.value)}>
          <option value="">Cambiar estado…</option>
          {opciones.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </select>
      ) : null}
      {opcion ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirmar();
          }}
        >
          {opcion.campo ? (
            <input
              className="adm-input"
              aria-label={opcion.campo}
              placeholder={opcion.campo}
              value={dato}
              required
              maxLength={200}
              onChange={(e) => setDato(e.target.value)}
              autoComplete="off"
            />
          ) : null}
          <p className="adm-suave adm-chico">{opcion.aviso}</p>
          <button type="submit" className="adm-boton" disabled={pendiente}>
            {pendiente ? 'Guardando…' : 'Confirmar'}
          </button>
          <button type="button" className="adm-boton adm-boton-secundario" disabled={pendiente} onClick={() => elegir('')}>
            Volver
          </button>
        </form>
      ) : null}
      {aviso ? (
        <p className={aviso.ok ? 'adm-ok' : 'adm-alerta'} role={aviso.ok ? 'status' : 'alert'}>
          {aviso.mensaje}
        </p>
      ) : null}
    </div>
  );
}
