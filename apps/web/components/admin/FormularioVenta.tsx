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
  const idLista = useId();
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

  function agregar(valor: string) {
    setBusqueda(valor);
    const p = productos.find((x) => x.texto === valor);
    if (!p) return;
    setLineas((l) => (l.some((x) => x.id === p.id) ? l : [...l, { id: p.id, cantidad: 1 }]));
    setBusqueda('');
  }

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

  return (
    <form className="adm-form" onSubmit={enviar}>
      <Campo etiqueta="Canal de venta">
        {(id) => (
          <select id={id} className="adm-input" value={v.canal} onChange={(e) => cambiar('canal', e.target.value)}>
            {Object.entries(CANALES_VENTA).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        )}
      </Campo>

      <h2>Productos</h2>
      <Campo etiqueta="Buscar y agregar producto">
        {(id) => <input id={id} className="adm-input" list={idLista} value={busqueda} onChange={(e) => agregar(e.target.value)} autoComplete="off" />}
      </Campo>
      <datalist id={idLista}>
        {productos.map((p) => (
          <option key={p.id} value={p.texto}>
            {p.precio} · {p.disponible} disponibles
          </option>
        ))}
      </datalist>
      {lineas.map((l) => {
        const p = productos.find((x) => x.id === l.id)!;
        return (
          <div className="adm-acciones" key={l.id}>
            <span>
              {p.texto} — {p.precio}
            </span>
            <input
              className="adm-input"
              type="number"
              min={1}
              max={Math.min(99, p.disponible)}
              value={l.cantidad}
              aria-label={`Cantidad de ${p.texto}`}
              onChange={(e) => setLineas((a) => a.map((x) => (x.id === l.id ? { ...x, cantidad: Number(e.target.value) } : x)))}
              style={{ width: '5rem' }}
            />
            <button type="button" className="adm-boton adm-boton-secundario" onClick={() => setLineas((a) => a.filter((x) => x.id !== l.id))}>
              Quitar
            </button>
          </div>
        );
      })}

      <h2>Cliente y envío</h2>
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
      {texto('direccion', 'Dirección')}
      {texto('barrio', 'Barrio (opcional)', false)}
      {texto('notas', 'Indicaciones de entrega (opcional)', false)}

      <h2>Pago</h2>
      <Campo etiqueta="Forma de pago">
        {(id) => (
          <select id={id} className="adm-input" value={v.cobro} onChange={(e) => cambiar('cobro', e.target.value)}>
            {conContraEntrega ? <option value="contra_entrega">Contra entrega</option> : null}
            <option value="pagado">Ya pagó (transferencia u otro)</option>
          </select>
        )}
      </Campo>
      {v.cobro === 'contra_entrega' ? texto('abono', 'Abono recibido (déjalo vacío si no abonó)', false) : null}
      {texto('referencia', 'Referencia del pago (opcional)', false)}
      {texto('codigo', 'Código de descuento (opcional)', false)}

      <p className="adm-suave adm-chico">
        Al crear el pedido confirmas que el cliente aceptó el tratamiento de sus datos. Se envía a MasterShop de inmediato y no se puede deshacer.
      </p>
      {error ? (
        <p className="adm-alerta" role="alert">
          {error}
        </p>
      ) : null}
      <div className="adm-acciones">
        <button type="submit" className="adm-boton" disabled={pendiente || lineas.length === 0}>
          {pendiente ? 'Creando…' : 'Crear pedido y enviar a MasterShop'}
        </button>
      </div>
    </form>
  );
}
