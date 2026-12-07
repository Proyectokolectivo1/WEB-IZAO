'use client';

import { useState, useTransition } from 'react';

/** Corrección manual del estado (D-065): elegir estado, escribir el motivo y confirmar. */
export function CambiarEstadoPedido({
  opciones,
  accion,
}: {
  opciones: { valor: string; etiqueta: string }[];
  accion: (estado: string, motivo: string) => Promise<{ ok: boolean; mensaje: string }>;
}) {
  const [estado, setEstado] = useState('');
  const [motivo, setMotivo] = useState('');
  const [aviso, setAviso] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [pendiente, iniciar] = useTransition();

  if (opciones.length === 0) {
    return <p className="adm-suave adm-chico">Disponible cuando el pago o el abono esté confirmado, o el pedido tenga guía.</p>;
  }
  return (
    <form
      className="adm-form"
      onSubmit={(e) => {
        e.preventDefault();
        iniciar(async () => {
          const r = await accion(estado, motivo);
          setAviso(r);
          if (r.ok) {
            setEstado('');
            setMotivo('');
          }
        });
      }}
    >
      <label className="adm-campo">
        Nuevo estado
        <select className="adm-input" value={estado} onChange={(e) => setEstado(e.target.value)} required>
          <option value="">Elige…</option>
          {opciones.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.etiqueta}
            </option>
          ))}
        </select>
      </label>
      <label className="adm-campo">
        Motivo (queda en la línea de tiempo)
        <input className="adm-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} required minLength={3} maxLength={300} />
      </label>
      <p className="adm-suave adm-chico">Solo cambia el estado: no mueve inventario, pagos ni MasterShop.</p>
      <button type="submit" className="adm-boton" disabled={pendiente || !estado}>
        {pendiente ? 'Guardando…' : 'Guardar estado'}
      </button>
      {aviso ? (
        <p className={aviso.ok ? 'adm-ok' : 'adm-alerta'} role={aviso.ok ? 'status' : 'alert'}>
          {aviso.mensaje}
        </p>
      ) : null}
    </form>
  );
}
