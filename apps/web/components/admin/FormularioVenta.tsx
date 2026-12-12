'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { CANALES_VENTA } from '@/lib/admin/pedidos/canales';
import type { EntradaVenta, ResultadoVenta } from '@/lib/admin/pedidos/venta-manual';

export type ProductoVenta = { id: string; texto: string; precio: string; disponible: number };
type Opcion = { id: string; name: string };

function Campo({ etiqueta, children }: { etiqueta: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="adm-campo">
      <label htmlFor={id} className="adm-etiqueta">
        {etiqueta}
      </label>
      {children(id)}
    </div>
  );
}

/** Venta por WhatsApp u otro canal (D-067). Precios, descuentos y stock los calcula el servidor. */
export function FormularioVenta({
  pais,
  productos,
  regiones,
  tiposDocumento,
  conContraEntrega,
  crear,
  ciudades,
}: {
  pais: 'CO' | 'EC';
  productos: ProductoVenta[];
  regiones: readonly Opcion[];
  tiposDocumento: readonly string[];
  conContraEntrega: boolean;
  crear: (e: EntradaVenta) => Promise<ResultadoVenta>;
  ciudades: (pais: 'co' | 'ec', regionId: string) => Promise<Opcion[]>;
}) {
  const router = useRouter();
  const idBuscar = useId();
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [lineas, setLineas] = useState<{ id: string; cantidad: number }[]>([]);
  const [busqueda, setBusqueda] = useState('');
  const [opcionesCiudad, setCiudades] = useState<Opcion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();
  const [v, setV] = useState({
    canal: 'whatsapp',
    cobro: conContraEntrega ? 'contra_entrega' : 'pagado',
    nombre: '',
    apellido: '',
    celular: '',
    correo: '',
    tipoDocumento: tiposDocumento[0] ?? 'CC',
    documento: '',
    regionId: '',
    ciudadId: '',
    barrio: '',
    direccion: '',
    notas: '',
    abono: '',
    referencia: '',
    codigo: '',
  });
  const cambiar = (k: keyof typeof v, valor: string) => setV((a) => ({ ...a, [k]: valor }));
  const texto = (k: keyof typeof v, etiqueta: string, requerido = true) => (
    <Campo etiqueta={etiqueta}>
      {(id) => <input id={id} className="adm-input" value={v[k]} required={requerido} onChange={(e) => cambiar(k, e.target.value)} autoComplete="off" />}
    </Campo>
  );

  function agregar(id: string) {
    setLineas((l) => (l.some((x) => x.id === id) ? l : [...l, { id, cantidad: 1 }]));
    setBusqueda('');
  }

  const consulta = busqueda.trim().toLocaleLowerCase('es');
  const sugerencias = consulta ? productos.filter((p) => p.texto.toLocaleLowerCase('es').includes(consulta)).slice(0, 8) : [];

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    iniciar(async () => {
      const r = await crear({
        ...v,
        clave,
        pais,
        cobro: v.cobro as EntradaVenta['cobro'],
        items: lineas.map((l) => ({ variant_id: l.id, quantity: l.cantidad })),
      });
      if (r.ok) {
        router.push(`/admin/pedidos/${r.orderId}`);
        return;
      }
      setClave(crypto.randomUUID());
      setError(r.mensaje);
    });
  }

  const seccion = (numero: number, titulo: string, children: React.ReactNode) => (
    <section className="nvo-tarjeta">
      <h2>
        <span aria-hidden="true">{numero}</span>
        {titulo}
      </h2>
      {children}
    </section>
  );
  const eleccion = (grupo: 'canal' | 'cobro', valor: string, titulo: string, detalle?: string) => (
    <label key={valor} className="nvo-eleccion">
      <input type="radio" name={grupo} value={valor} checked={v[grupo] === valor} onChange={() => cambiar(grupo, valor)} />
      <span>
        <strong>{titulo}</strong>
        {detalle ? <small>{detalle}</small> : null}
      </span>
    </label>
  );
  const unidades = lineas.reduce((n, l) => n + l.cantidad, 0);

  return (
    <form className="nvo-formulario" onSubmit={enviar}>
      <div className="nvo-columna">
        {seccion(1, 'Canal de venta', (
          <div className="nvo-fichas" role="radiogroup" aria-label="Canal de venta">
            {Object.entries(CANALES_VENTA).map(([k, n]) => eleccion('canal', k, n))}
          </div>
        ))}

        {seccion(2, 'Productos', (
          <>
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
                  if (sugerencias[0]) agregar(sugerencias[0].id);
                }}
                autoComplete="off"
              />
            </div>
            {consulta ? (
              <ul className="nvo-sugerencias">
                {sugerencias.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => agregar(p.id)}>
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
            {lineas.length === 0 ? <p className="nvo-vacio">Aún no has agregado productos.</p> : null}
            {lineas.map((l) => {
              const p = productos.find((x) => x.id === l.id)!;
              return (
                <div className="nvo-linea" key={l.id}>
                  <span>
                    <strong>{p.texto}</strong>
                    <small>{p.precio} c/u</small>
                  </span>
                  <input
                    className="adm-input"
                    type="number"
                    min={1}
                    max={Math.min(99, p.disponible)}
                    value={l.cantidad}
                    aria-label={`Cantidad de ${p.texto}`}
                    onChange={(e) => setLineas((a) => a.map((x) => (x.id === l.id ? { ...x, cantidad: Number(e.target.value) } : x)))}
                  />
                  <button type="button" className="nvo-quitar" aria-label={`Quitar ${p.texto}`} onClick={() => setLineas((a) => a.filter((x) => x.id !== l.id))}>
                    ×
                  </button>
                </div>
              );
            })}
          </>
        ))}

        {seccion(3, 'Cliente', (
          <div className="nvo-campos">
            {texto('nombre', 'Nombre')}
            {texto('apellido', 'Apellido')}
            {texto('celular', 'Celular (WhatsApp)')}
            {texto('correo', 'Correo (opcional)', false)}
            <Campo etiqueta="Tipo de documento">
              {(id) => (
                <select id={id} className="adm-input" value={v.tipoDocumento} onChange={(e) => cambiar('tipoDocumento', e.target.value)}>
                  {tiposDocumento.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              )}
            </Campo>
            {texto('documento', 'Número de documento')}
          </div>
        ))}

        {seccion(4, 'Entrega', (
          <div className="nvo-campos">
            <Campo etiqueta={pais === 'CO' ? 'Departamento' : 'Provincia'}>
              {(id) => (
                <select
                  id={id}
                  className="adm-input"
                  required
                  value={v.regionId}
                  onChange={(e) => {
                    const region = e.target.value;
                    setV((a) => ({ ...a, regionId: region, ciudadId: '' }));
                    setCiudades([]);
                    if (region) void ciudades(pais === 'CO' ? 'co' : 'ec', region).then(setCiudades);
                  }}
                >
                  <option value="">Elige…</option>
                  {regiones.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            <Campo etiqueta="Ciudad">
              {(id) => (
                <select id={id} className="adm-input" required value={v.ciudadId} onChange={(e) => cambiar('ciudadId', e.target.value)}>
                  <option value="">Elige…</option>
                  {opcionesCiudad.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            <div className="nvo-ancho">{texto('direccion', 'Dirección')}</div>
            {texto('barrio', 'Barrio (opcional)', false)}
            {texto('notas', 'Indicaciones de entrega (opcional)', false)}
          </div>
        ))}

        {seccion(5, 'Pago', (
          <>
            <div className="nvo-opciones" role="radiogroup" aria-label="Forma de pago">
              {conContraEntrega ? eleccion('cobro', 'contra_entrega', 'Contra entrega', 'Paga al recibir') : null}
              {eleccion('cobro', 'pagado', 'Ya pagó', 'Transferencia u otro')}
            </div>
            <div className="nvo-campos">
              {v.cobro === 'contra_entrega' ? texto('abono', 'Abono recibido (déjalo vacío si no abonó)', false) : null}
              {texto('referencia', 'Referencia del pago (opcional)', false)}
              {texto('codigo', 'Código de descuento (opcional)', false)}
            </div>
          </>
        ))}
      </div>

      <aside className="nvo-tarjeta nvo-resumen">
        <h2>Resumen</h2>
        <dl>
          <div>
            <dt>Canal</dt>
            <dd>{CANALES_VENTA[v.canal as keyof typeof CANALES_VENTA]}</dd>
          </div>
          <div>
            <dt>Cliente</dt>
            <dd>{[v.nombre, v.apellido].filter(Boolean).join(' ') || '—'}</dd>
          </div>
          <div>
            <dt>Productos</dt>
            <dd>{unidades}</dd>
          </div>
          <div>
            <dt>Pago</dt>
            <dd>{v.cobro === 'contra_entrega' ? 'Contra entrega' : 'Ya pagó'}</dd>
          </div>
        </dl>
        <p className="adm-suave adm-chico">
          El total se calcula al crear el pedido. Al crearlo confirmas que el cliente aceptó el tratamiento de sus datos. Se envía a MasterShop de inmediato y no se puede deshacer.
        </p>
        {error ? (
          <p className="adm-alerta" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="adm-boton" disabled={pendiente || lineas.length === 0}>
          {pendiente ? 'Creando…' : 'Crear pedido y enviar a MasterShop'}
        </button>
        {lineas.length === 0 ? <p className="nvo-vacio">Agrega un producto para continuar.</p> : null}
      </aside>
    </form>
  );
}
