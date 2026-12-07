'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sinAvisar, type PedidoNuevo, type RespuestaNuevos } from '@/lib/admin/pedidos/avisos';
import { prepararSonido, sonarCaja, sonidoListo } from './sonido-caja';

const CADA_MS = 15_000;
const CLAVE = 'izao:alertas-pedidos';

function notificar(p: PedidoNuevo) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(`Nuevo pedido ${p.total}`, {
      body: `${p.numero} · ${p.metodo} · ${[p.ciudad, p.pais].filter(Boolean).join(', ')}`,
      tag: p.id,
    });
    n.onclick = () => {
      window.focus();
      window.location.href = `/admin/pedidos/${p.id}`;
    };
  } catch {
    // Chrome para Android no permite `new Notification`: quedan el sonido y el aviso en pantalla.
  }
}

function pedirPermiso() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
}

/** Revisa cada pocos segundos si entró un pedido y avisa con sonido, aviso en pantalla y notificación. */
export function AvisoPedidos() {
  const [activo, setActivo] = useState(false);
  const [sinSonido, setSinSonido] = useState(false);
  const [sinSesion, setSinSesion] = useState(false);
  const [avisos, setAvisos] = useState<PedidoNuevo[]>([]);
  const vistos = useRef(new Set<string>());
  const cursor = useRef<string | null>(null);
  const estabaMudo = useRef(false);

  useEffect(() => {
    try {
      setActivo(window.localStorage.getItem(CLAVE) !== '0');
    } catch {
      setActivo(true);
    }
  }, []);

  // El navegador bloquea el audio hasta que la persona toque la página (también tras recargar).
  useEffect(() => {
    if (!activo) return;
    setSinSonido(!sonidoListo());
    const despertar = () => {
      const ctx = prepararSonido();
      void ctx?.resume().then(() => setSinSonido(false));
      pedirPermiso();
    };
    document.addEventListener('pointerdown', despertar);
    document.addEventListener('keydown', despertar);
    return () => {
      document.removeEventListener('pointerdown', despertar);
      document.removeEventListener('keydown', despertar);
    };
  }, [activo]);

  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    let ocupado = false;
    cursor.current = null;
    const revisar = async () => {
      if (ocupado) return;
      ocupado = true;
      try {
        const q = cursor.current ? `?desde=${encodeURIComponent(cursor.current)}` : '';
        const r = await fetch(`/api/admin/pedidos/nuevos${q}`, { cache: 'no-store' });
        // La sesión dura 12 h: sin este aviso la alerta dejaría de sonar sin que nadie lo note.
        if (vivo) setSinSesion(r.status === 401);
        if (!r.ok || !vivo) return;
        const cuerpo = (await r.json()) as RespuestaNuevos;
        cursor.current = cuerpo.cursor;
        const nuevos = sinAvisar(vistos.current, cuerpo.pedidos);
        if (nuevos.length === 0) return;
        sonarCaja();
        nuevos.forEach(notificar);
        setAvisos((previos) => [...nuevos.reverse(), ...previos].slice(0, 4));
      } catch {
        // Sin red o sesión vencida: se reintenta en la siguiente vuelta.
      } finally {
        ocupado = false;
      }
    };
    void revisar();
    const reloj = window.setInterval(() => void revisar(), CADA_MS);
    return () => {
      vivo = false;
      window.clearInterval(reloj);
    };
  }, [activo]);

  const alternar = useCallback(() => {
    // El primer toque tras abrir el panel solo habilita el sonido: no debe apagar la alerta.
    if (activo && estabaMudo.current) {
      estabaMudo.current = false;
      sonarCaja();
      return;
    }
    const siguiente = !activo;
    setActivo(siguiente);
    try {
      window.localStorage.setItem(CLAVE, siguiente ? '1' : '0');
    } catch {
      // Sin almacenamiento: vale solo para esta visita.
    }
    if (!siguiente) return;
    sonarCaja(); // Prueba del sonido y desbloqueo del audio con este toque.
    pedirPermiso();
  }, [activo]);

  return (
    <div className="adm-avisos">
      <div role="status" aria-live="assertive" className="adm-avisos-lista">
        {avisos.map((p) => (
          <div key={p.id} className="adm-aviso-pedido">
            <Link href={`/admin/pedidos/${p.id}`} onClick={() => setAvisos((l) => l.filter((x) => x.id !== p.id))}>
              <strong>Nuevo pedido · {p.total}</strong>
              <span>
                {p.numero} · {p.metodo} · {p.estado}
              </span>
            </Link>
            <button type="button" onClick={() => setAvisos((l) => l.filter((x) => x.id !== p.id))} aria-label={`Cerrar aviso del pedido ${p.numero}`}>
              ×
            </button>
          </div>
        ))}
      </div>
      {sinSesion ? (
        <a className="adm-avisos-boton adm-avisos-sesion" href="/admin/login">
          Sesión vencida: entra de nuevo para recibir alertas
        </a>
      ) : null}
      <button
        type="button"
        className="adm-avisos-boton"
        aria-pressed={activo}
        onPointerDown={() => {
          estabaMudo.current = !sonidoListo();
        }}
        onKeyDown={() => {
          estabaMudo.current = !sonidoListo();
        }}
        onClick={alternar}
      >
        {!activo ? 'Activar alerta de pedidos' : sinSonido ? 'Toca la pantalla para oír las alertas' : 'Alertas activas'}
      </button>
    </div>
  );
}
