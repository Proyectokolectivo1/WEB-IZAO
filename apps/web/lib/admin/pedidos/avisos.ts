/** Aviso de pedido nuevo en el panel: tipos y lógica pura, compartidos por la API y el navegador. */
export type PedidoNuevo = {
  id: string;
  numero: string;
  pais: string;
  total: string;
  metodo: string;
  estado: string;
  ciudad: string | null;
  creado: string;
};

export type RespuestaNuevos = { cursor: string; pedidos: PedidoNuevo[] };

/** Margen hacia atrás al consultar: un pedido puede confirmarse en la base un poco después de su `created_at`. */
export const MARGEN_MS = 30_000;

/** Los que aún no se han avisado; los marca como vistos. */
export function sinAvisar(vistos: Set<string>, pedidos: readonly PedidoNuevo[]): PedidoNuevo[] {
  const nuevos = pedidos.filter((p) => !vistos.has(p.id));
  for (const p of nuevos) vistos.add(p.id);
  return nuevos;
}

/** Pago en línea sin terminar: todavía no es una venta y no se avisa. */
export const ESTADOS_SIN_AVISO = ['pendiente_pago', 'pago_rechazado', 'expirado'] as const;
