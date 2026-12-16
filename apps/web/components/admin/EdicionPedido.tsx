'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, useTransition } from 'react';
import type { ProductoVenta } from './FormularioVenta';

type Aviso = { ok: boolean; texto: string } | null;
type Respuesta = { ok: boolean; mensaje?: string; errores?: Record<string, string> };

function AvisoEdicion({ aviso }: { aviso: Aviso }) {
  if (!aviso) return null;
  return (
    <p className={aviso.ok ? 'adm-ok' : 'adm-alerta'} role={aviso.ok ? 'status' : 'alert'}>
      {aviso.texto}
    </p>
  );
}

function CampoMotivo({ valor, onCambio }: { valor: string; onCambio: (v: string) => void }) {
  const id = useId();
  return (
    <div className="adm-campo">
      <label htmlFor={id} className="adm-etiqueta">
        Motivo del cambio (queda en el historial)
      </label>
      <input id={id} className="adm-input" value={valor} maxLength={300} onChange={(e) => onCambio(e.target.value)} autoComplete="off" />
    </div>
  );
}

// ── Productos ────────────────────────────────────────────────────────────────────────────────────

export type LineaInicial = { variant_id: string; texto: string; precio: string; cantidad: number };
type Vista = { total: string; recaudo: string; abono: string; antesTotal: string; antesRecaudo: string };

/**
 * Agregar, quitar o cambiar cantidades de un pedido contra entrega (D-070). Dos pasos: «Revisar cambios» muestra el
 * total y lo que se cobrará al entregar (calculado en el servidor) y pide el motivo; solo entonces se guarda.
 */
export function EditarProductosPedido({
  version,
  productos,
  iniciales,
  previsualizar,
  guardar,
}: {
  version: string;
  productos: ProductoVenta[];
  iniciales: LineaInicial[];
  previsualizar: (lineas: { variant_id: string; cantidad: number }[]) => Promise<({ ok: true } & Vista) | { ok: false; mensaje: string }>;
  guardar: (lineas: { variant_id: string; cantidad: number }[], motivo: string, version: string) => Promise<Respuesta>;
}) {
  const router = useRouter();
  const idBuscar = useId();
  const [abierto, setAbierto] = useState(false);
  const [lineas, setLineas] = useState(iniciales);
  const [busqueda, setBusqueda] = useState('');
  const [vista, setVista] = useState<Vista | null>(null);
  const [motivo, setMotivo] = useState('');
  const [aviso, setAviso] = useState<Aviso>(null);
  const [pendiente, iniciar] = useTransition();

  const consulta = busqueda.trim().toLocaleLowerCase('es');
  const sugerencias = consulta ? productos.filter((p) => p.texto.toLocaleLowerCase('es').includes(consulta)).slice(0, 8) : [];
  const enviar = () => lineas.map((l) => ({ variant_id: l.variant_id, cantidad: l.cantidad }));

  function agregar(p: ProductoVenta) {
    setLineas((a) => (a.some((x) => x.variant_id === p.id) ? a : [...a, { variant_id: p.id, texto: p.texto, precio: p.precio, cantidad: 1 }]));
    setBusqueda('');
    setVista(null);
  }

  function cambiar(fn: (a: LineaInicial[]) => LineaInicial[]) {
    setLineas(fn);
    setVista(null);
  }

  if (!abierto) {
    return (
      <div>
        <button type="button" className="adm-boton adm-boton-secundario" onClick={() => setAbierto(true)}>
          Editar productos
        </button>
        <AvisoEdicion aviso={aviso} />
      </div>
    );
  }

  return (
    <div className="adm-form adm-form-ancho">
      <div className="adm-campo">
        <label htmlFor={idBuscar} className="adm-etiqueta">
          Buscar y agregar producto
        </label>
        <input
          id={idBuscar}
          type="search"
          className="adm-input"
          placeholder="Nombre o referencia"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (sugerencias[0]) agregar(sugerencias[0]);
          }}
          autoComplete="off"
        />
      </div>
      {consulta ? (
        <ul className="nvo-sugerencias">
          {sugerencias.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => agregar(p)}>
                <span>{p.texto}</span>
                <small>
                  {p.precio} · {p.disponible} disponibles
                </small>
              </button>
            </li>
          ))}
          {sugerencias.length === 0 ? <li className="nvo-vacio">No hay productos con ese nombre.</li> : null}
        </ul>
      ) : null}
      {lineas.length === 0 ? <p className="nvo-vacio">El pedido debe tener al menos un producto.</p> : null}
      {lineas.map((l) => (
        <div className="nvo-linea" key={l.variant_id}>
          <span>
            <strong>{l.texto}</strong>
            <small>{l.precio} c/u</small>
          </span>
          <input
            className="adm-input"
            type="number"
            min={1}
            max={20}
            value={l.cantidad}
            aria-label={`Cantidad de ${l.texto}`}
            onChange={(e) => cambiar((a) => a.map((x) => (x.variant_id === l.variant_id ? { ...x, cantidad: Number(e.target.value) } : x)))}
          />
          <button type="button" className="nvo-quitar" aria-label={`Quitar ${l.texto}`} onClick={() => cambiar((a) => a.filter((x) => x.variant_id !== l.variant_id))}>
            ×
          </button>
        </div>
      ))}

      {vista ? (
        <div className="adm-aviso" role="status">
          <p>
            <strong>Total del pedido:</strong> {vista.antesTotal} → {vista.total}
          </p>
          <p>
            <strong>Cobrar al entregar:</strong> {vista.antesRecaudo} → {vista.recaudo} (abono registrado: {vista.abono})
          </p>
          <CampoMotivo valor={motivo} onCambio={setMotivo} />
        </div>
      ) : null}
      <AvisoEdicion aviso={aviso} />

      <div className="adm-acciones">
        {vista ? (
          <button
            type="button"
            className="adm-boton"
            disabled={pendiente || motivo.trim().length < 3}
            onClick={() =>
              iniciar(async () => {
                const r = await guardar(enviar(), motivo, version);
                setAviso({ ok: r.ok, texto: r.mensaje ?? (r.ok ? 'Guardado.' : 'No se pudo guardar.') });
                if (r.ok) {
                  setAbierto(false);
                  setVista(null);
                  setMotivo('');
                  router.refresh();
                }
              })
            }
          >
            {pendiente ? 'Guardando…' : 'Sí, guardar cambios'}
          </button>
        ) : (
          <button
            type="button"
            className="adm-boton"
            disabled={pendiente || lineas.length === 0 || lineas.some((l) => !Number.isInteger(l.cantidad) || l.cantidad < 1)}
            onClick={() =>
              iniciar(async () => {
                setAviso(null);
                const r = await previsualizar(enviar());
                if (r.ok) setVista(r);
                else setAviso({ ok: false, texto: r.mensaje });
              })
            }
          >
            {pendiente ? 'Calculando…' : 'Revisar cambios'}
          </button>
        )}
        <button
          type="button"
          className="adm-boton adm-boton-secundario"
          disabled={pendiente}
          onClick={() => {
            setAbierto(false);
            setLineas(iniciales);
            setVista(null);
            setAviso(null);
          }}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

// ── Dirección y contacto ─────────────────────────────────────────────────────────────────────────

export type DireccionInicial = {
  contact_first_name: string;
  contact_last_name: string;
  contact_phone: string;
  contact_email: string;
  shipping_region_id: string;
  shipping_city_id: string;
  shipping_district: string;
  shipping_address1: string;
  shipping_address2: string;
  shipping_notes: string;
};

type Opcion = { id: string; name: string };

/** Corregir contacto y dirección de envío antes de MasterShop (D-070), p. ej. cuando rechazó la dirección. */
export function EditarDireccionPedido({
  version,
  regiones,
  inicial,
  etiquetaRegion,
  ciudades,
  guardar,
}: {
  version: string;
  regiones: Opcion[];
  inicial: DireccionInicial;
  etiquetaRegion: string;
  ciudades: (regionId: string) => Promise<Opcion[]>;
  guardar: (datos: Record<string, string>, motivo: string, version: string) => Promise<Respuesta>;
}) {
  const router = useRouter();
  const base = useId();
  const [abierto, setAbierto] = useState(false);
  const [v, setV] = useState(inicial);
  const [listaCiudades, setListaCiudades] = useState<Opcion[]>([]);
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState<Aviso>(null);
  const [pendiente, iniciar] = useTransition();

  useEffect(() => {
    if (!abierto || !v.shipping_region_id) return;
    let vivo = true;
    void ciudades(v.shipping_region_id).then((c) => {
      if (vivo) setListaCiudades(c);
    });
    return () => {
      vivo = false;
    };
  }, [abierto, v.shipping_region_id, ciudades]);

  const cambiar = (k: keyof DireccionInicial, valor: string) => setV((a) => ({ ...a, [k]: valor }));
  const campo = (k: keyof DireccionInicial, etiqueta: string) => (
    <div className="adm-campo">
      <label htmlFor={`${base}-${k}`} className="adm-etiqueta">
        {etiqueta}
      </label>
      <input id={`${base}-${k}`} className="adm-input" value={v[k]} onChange={(e) => cambiar(k, e.target.value)} autoComplete="off" aria-invalid={errores[k] ? true : undefined} />
      {errores[k] ? <p className="adm-error-campo">{errores[k]}</p> : null}
    </div>
  );
  const errorTelefono = errores.contact_phone;

  if (!abierto) {
    return (
      <div>
        <button type="button" className="adm-boton adm-boton-secundario" onClick={() => setAbierto(true)}>
          Corregir dirección o contacto
        </button>
        <AvisoEdicion aviso={aviso} />
      </div>
    );
  }

  return (
    <form
      className="adm-form adm-form-ancho"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        iniciar(async () => {
          setErrores({});
          const r = await guardar(v, motivo, version);
          setAviso({ ok: r.ok, texto: r.mensaje ?? (r.ok ? 'Guardado.' : 'No se pudo guardar.') });
          if (r.errores) setErrores(r.errores);
          if (r.ok) {
            setAbierto(false);
            setMotivo('');
            router.refresh();
          }
        });
      }}
    >
      <div className="nvo-campos">
        {campo('contact_first_name', 'Nombre')}
        {campo('contact_last_name', 'Apellido')}
        {campo('contact_phone', 'Celular (WhatsApp)')}
        {errorTelefono && !errores.contact_phone ? <p className="adm-error-campo">{errorTelefono}</p> : null}
        {campo('contact_email', 'Correo (opcional)')}
        <div className="adm-campo">
          <label htmlFor={`${base}-region`} className="adm-etiqueta">
            {etiquetaRegion}
          </label>
          <select
            id={`${base}-region`}
            className="adm-input"
            value={v.shipping_region_id}
            onChange={(e) => setV((a) => ({ ...a, shipping_region_id: e.target.value, shipping_city_id: '' }))}
          >
            <option value="">Elige…</option>
            {regiones.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {errores.shipping_region_id ? <p className="adm-error-campo">{errores.shipping_region_id}</p> : null}
        </div>
        <div className="adm-campo">
          <label htmlFor={`${base}-ciudad`} className="adm-etiqueta">
            Ciudad
          </label>
          <select id={`${base}-ciudad`} className="adm-input" value={v.shipping_city_id} onChange={(e) => cambiar('shipping_city_id', e.target.value)}>
            <option value="">Elige…</option>
            {listaCiudades.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {errores.shipping_city_id ? <p className="adm-error-campo">{errores.shipping_city_id}</p> : null}
        </div>
        {campo('shipping_district', 'Barrio')}
        {campo('shipping_address1', 'Dirección')}
        {campo('shipping_address2', 'Complemento (apto, torre)')}
        {campo('shipping_notes', 'Indicaciones para la entrega')}
      </div>
      <CampoMotivo valor={motivo} onCambio={setMotivo} />
      <AvisoEdicion aviso={aviso} />
      <div className="adm-acciones">
        <button type="submit" className="adm-boton" disabled={pendiente || motivo.trim().length < 3}>
          {pendiente ? 'Guardando…' : 'Guardar dirección'}
        </button>
        <button
          type="button"
          className="adm-boton adm-boton-secundario"
          disabled={pendiente}
          onClick={() => {
            setAbierto(false);
            setV(inicial);
            setErrores({});
            setAviso(null);
          }}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
