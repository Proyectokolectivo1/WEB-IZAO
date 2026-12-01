'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { debeMostrarSede, EVENTO_ABRIR_SEDE, recordarSede, sedeRecordada, type OpcionSede } from '@/lib/store/sede';
import { esPais } from '@/lib/store/pais';
import type { CodigoPais } from '@/lib/store/types';

// La ventana se baja solo cuando hace falta: no suma al JS inicial ni se pinta en el HTML (sin CLS, sin estorbar a los robots).
const ModalSede = dynamic(() => import('./ModalSede'), { ssr: false });

interface Props {
  pais: CodigoPais;
  opciones: OpcionSede[];
}

/**
 * Primera visita sin país elegido: ya no pregunta (fricción en tráfico de pauta); guarda el país de la URL. La ventana
 * solo se abre a mano con el evento `izao:abrir-sede` (botón de la cabecera). No sale en el pago ni en el seguimiento.
 */
export function SelectorSede({ pais, opciones }: Props) {
  const ruta = usePathname();
  const [estado, setEstado] = useState<{ abierto: boolean; cerrable: boolean; elegido: CodigoPais | null } | null>(null);

  useEffect(() => {
    const previo = sedeRecordada();
    const elegido = esPais(previo.cookiePais?.toLowerCase()) ? (previo.cookiePais!.toLowerCase() as CodigoPais) : null;
    // Si la cookie se perdió pero hay copia local, se restaura en silencio.
    if (!elegido && esPais(previo.guardado?.toLowerCase())) recordarSede(previo.guardado!.toLowerCase() as CodigoPais);
    // Primera visita: la tienda de la URL (/co o /ec) ya es la elección. Se recuerda en silencio, sin preguntar (D-063).
    if (debeMostrarSede({ ruta, ...previo, agente: navigator.userAgent })) recordarSede(pais);
  }, [ruta, pais]);

  // Apertura manual (el país ya está elegido: se puede cerrar).
  useEffect(() => {
    const alAbrir = () => {
      const previo = sedeRecordada();
      const c = (previo.cookiePais ?? previo.guardado)?.toLowerCase();
      setEstado({ abierto: true, cerrable: true, elegido: esPais(c) ? c : pais });
    };
    window.addEventListener(EVENTO_ABRIR_SEDE, alAbrir);
    return () => window.removeEventListener(EVENTO_ABRIR_SEDE, alAbrir);
  }, [pais]);

  const cerrar = useCallback(() => setEstado((e) => (e ? { ...e, abierto: false } : e)), []);

  if (!estado) return null;
  return <ModalSede abierto={estado.abierto} onCerrar={cerrar} cerrable={estado.cerrable} paisActual={pais} paisElegido={estado.elegido} opciones={opciones} />;
}
