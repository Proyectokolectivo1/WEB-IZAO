'use client';

import { useId, useState, useTransition } from 'react';

type Ciudad = { id: string; nombre: string; region: string };
type Opcion = { id: string; name: string };

/**
 * Ciudades de despacho interno del país (D-072): sus pedidos no van a la transportadora; quedan en «Despacho interno»
 * y el equipo los marca entregados desde el pedido.
 */
export function FormularioDespachoInterno({
  pais,
  inicial,
  regiones,
  etiquetaRegion,
  ciudadesDe,
  guardar,
}: {
  pais: 'CO' | 'EC';
  inicial: Ciudad[];
  regiones: Opcion[];
  etiquetaRegion: string;
  ciudadesDe: (pais: string, regionId: string) => Promise<Opcion[]>;
  guardar: (pais: string, ids: string[]) => Promise<{ ok: true; mensaje: string; ciudades: Ciudad[] } | { ok: false; mensaje: string }>;
}) {
  const base = useId();
  const [lista, setLista] = useState(inicial);
  const [region, setRegion] = useState('');
  const [opciones, setOpciones] = useState<Opcion[]>([]);
  const [ciudad, setCiudad] = useState('');
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pendiente, iniciar] = useTransition();
  const cambiado = lista.map((c) => c.id).join() !== inicial.map((c) => c.id).join();

  function elegirRegion(id: string) {
    setRegion(id);
    setCiudad('');
    setOpciones([]);
    if (id) void ciudadesDe(pais, id).then(setOpciones);
  }

  function agregar() {
    const o = opciones.find((x) => x.id === ciudad);
    const r = regiones.find((x) => x.id === region);
    if (!o || !r || lista.some((c) => c.id === o.id)) return;
    setLista((l) => [...l, { id: o.id, nombre: o.name, region: r.name }].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
    setCiudad('');
    setAviso(null);
  }

  return (
    <div className="adm-form adm-form-ancho">
      {lista.length === 0 ? (
        <p className="adm-vacio">Ninguna ciudad: todos los pedidos van a la transportadora.</p>
      ) : (
        <ul className="adm-lista-chips" aria-label="Ciudades de despacho interno">
          {lista.map((c) => (
            <li key={c.id} className="adm-insignia">
              {c.nombre} <span className="adm-suave">· {c.region}</span>{' '}
              <button
                type="button"
                className="adm-boton-icono"
                aria-label={`Quitar ${c.nombre}`}
                onClick={() => {
                  setLista((l) => l.filter((x) => x.id !== c.id));
                  setAviso(null);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="adm-fila">
        <div className="adm-campo">
          <label htmlFor={`${base}-region`} className="adm-etiqueta">
            {etiquetaRegion}
          </label>
          <select id={`${base}-region`} className="adm-input" value={region} onChange={(e) => elegirRegion(e.target.value)}>
            <option value="">Elige…</option>
            {regiones.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div className="adm-campo">
          <label htmlFor={`${base}-ciudad`} className="adm-etiqueta">
            Ciudad
          </label>
          <select id={`${base}-ciudad`} className="adm-input" value={ciudad} disabled={!region} onChange={(e) => setCiudad(e.target.value)}>
            <option value="">Elige…</option>
            {opciones.map((o) => (
              <option key={o.id} value={o.id} disabled={lista.some((c) => c.id === o.id)}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="adm-boton adm-boton-secundario" disabled={!ciudad} onClick={agregar}>
          Agregar ciudad
        </button>
      </div>

      {aviso ? (
        <p className={aviso.ok ? 'adm-ok' : 'adm-alerta'} role={aviso.ok ? 'status' : 'alert'}>
          {aviso.texto}
        </p>
      ) : null}
      <div className="adm-acciones">
        <button
          type="button"
          className="adm-boton"
          disabled={pendiente || !cambiado}
          onClick={() =>
            iniciar(async () => {
              const r = await guardar(
                pais,
                lista.map((c) => c.id),
              );
              setAviso({ ok: r.ok, texto: r.mensaje });
              if (r.ok) setLista(r.ciudades);
            })
          }
        >
          {pendiente ? 'Guardando…' : 'Guardar ciudades'}
        </button>
      </div>
    </div>
  );
}
