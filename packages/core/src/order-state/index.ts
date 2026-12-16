/**
 * Máquina de estados del pedido (§16, D-002).
 *
 * Funciones puras: validan la transición y devuelven el evento que se escribe en
 * `order_events`. El `transitionOrder(orderId, to, actor, payload)` del servidor
 * (con `select … for update`) debe usar `transicionar` y no cambiar `orders.status`
 * por otro camino.
 */

/** Los 17 estados, en el mismo orden que el `check` de `orders.status`. */
export const ORDER_STATUSES = [
  'pendiente_pago',
  'pago_rechazado',
  'expirado',
  'esperando_abono',
  'abandonado',
  'pendiente_manual',
  'pagado',
  'abono_pagado',
  'error_transportadora',
  'enviado_transportadora',
  'en_preparacion',
  'en_transito',
  'entregado',
  'devuelto',
  'cancelado',
  'reclamacion',
  'requiere_reembolso',
  // D-072: ciudades que despacha el equipo propio, sin transportadora.
  'despacho_interno',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Transiciones válidas. Fuente: tabla de §16, más:
 * - D-002: `pendiente_manual → expirado` al vencer la reserva.
 * - §12.2: abono aprobado tarde para un pedido `abandonado` sin stock →
 *   `requiere_reembolso` (§16 lo describe como "pago tardío sin stock"). Aprobado por el dueño.
 * - Pago completo aprobado después de `expirado` (D-059, reemplaza la decisión de la Oleada 1): si el
 *   stock se puede volver a reservar → `pagado` (se despacha) con alerta `pago_tardio_reactivado`; si no →
 *   `requiere_reembolso` con alerta, para que el dinero cobrado nunca quede sin rastro.
 * - Decisión del dueño (Oleada 1): MasterShop puede cancelar (id 9) un pedido en 3–4 →
 *   `en_preparacion → cancelado`, para no bloquear el pedido ni perder la cancelación.
 *   `en_transito → cancelado` sigue prohibida: un envío en tránsito no se cancela, se devuelve.
 * - D-061: `error_transportadora → cancelado` para un pedido pagado que MasterShop nunca aceptó. La hace el admin con
 *   motivo obligatorio (`requiereMotivo`) por `cancelar_pedido`, que devuelve el stock y deja la alerta
 *   `reembolso_manual_pendiente` con los pagos aprobados. No hay `error_transportadora → requiere_reembolso`: el
 *   reembolso se marca con esa alerta y el pedido queda `cancelado` (terminal: no se puede reenviar a MasterShop).
 */
/* D-064: `esperando_abono → cancelado`, la hace el admin con motivo porque contra entrega ya no vence sola. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> =
  Object.freeze({
    pendiente_pago: ['pagado', 'pago_rechazado', 'expirado'],
    pago_rechazado: ['pendiente_pago', 'expirado'],
    // D-068: un expirado se puede recuperar como contra entrega o cerrar como cancelado desde el panel.
    expirado: ['pagado', 'requiere_reembolso', 'esperando_abono', 'cancelado'],
    esperando_abono: ['abono_pagado', 'abandonado', 'cancelado'],
    abandonado: ['abono_pagado', 'requiere_reembolso'],
    pendiente_manual: ['pagado', 'cancelado', 'expirado'],
    pagado: ['enviado_transportadora', 'error_transportadora', 'despacho_interno'],
    abono_pagado: ['enviado_transportadora', 'error_transportadora', 'despacho_interno'],
    error_transportadora: ['enviado_transportadora', 'cancelado', 'despacho_interno'],
    // D-072: lo entrega el equipo propio; el admin lo marca entregado o lo cancela (devuelve el stock).
    despacho_interno: ['entregado', 'cancelado'],
    enviado_transportadora: ['en_preparacion', 'cancelado'],
    en_preparacion: ['en_transito', 'cancelado'],
    en_transito: ['entregado', 'devuelto', 'reclamacion'],
    entregado: ['reclamacion'],
    devuelto: [],
    cancelado: [],
    reclamacion: [],
    requiere_reembolso: ['cancelado'],
  });

export const TERMINAL_STATUSES: readonly OrderStatus[] = Object.freeze(
  ORDER_STATUSES.filter((s) => ORDER_TRANSITIONS[s].length === 0),
);

const STATUS_SET: ReadonlySet<string> = new Set(ORDER_STATUSES);

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && STATUS_SET.has(value);
}

export function isTerminal(status: OrderStatus): boolean {
  return isOrderStatus(status) && ORDER_TRANSITIONS[status].length === 0;
}

export function siguientesEstados(from: OrderStatus): readonly OrderStatus[] {
  return isOrderStatus(from) ? ORDER_TRANSITIONS[from] : [];
}

export function puedeTransicionar(from: OrderStatus, to: OrderStatus): boolean {
  if (!isOrderStatus(from) || !isOrderStatus(to)) return false;
  return ORDER_TRANSITIONS[from].includes(to);
}

/** Actor de `order_events`: mismo patrón que el `check` de la base. */
export type OrderActor = 'system' | 'agent' | `admin:${string}` | `webhook:${string}`;

const ACTOR_RE = /^(system|agent|admin:.+|webhook:.+)$/;

export function isValidActor(actor: string): actor is OrderActor {
  return ACTOR_RE.test(actor);
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Fila a insertar en `order_events` (sin `order_id`, que pone el servidor). */
export interface OrderStatusEvent {
  readonly type: 'status_changed';
  readonly from_status: OrderStatus;
  readonly to_status: OrderStatus;
  readonly actor: OrderActor;
  readonly payload: Readonly<Record<string, JsonValue>>;
}

export type TransitionErrorCode =
  | 'UNKNOWN_STATUS'
  | 'SAME_STATE'
  | 'TERMINAL_STATE'
  | 'INVALID_TRANSITION'
  | 'INVALID_ACTOR'
  /** D-061: la transición la hace una persona y exige `payload.motivo` (texto no vacío). */
  | 'MOTIVO_REQUERIDO';

export interface TransitionError {
  readonly code: TransitionErrorCode;
  readonly message: string;
}

export type TransitionResult =
  | { readonly ok: true; readonly event: OrderStatusEvent }
  | { readonly ok: false; readonly error: TransitionError };

export interface TransitionInput {
  from: OrderStatus;
  to: OrderStatus;
  actor: string;
  payload?: Record<string, JsonValue>;
}

/**
 * Transiciones manuales (actor `admin:*`) que exigen `payload.motivo` (D-061). Las automáticas (p. ej. MasterShop
 * informa 9 Cancelada) no lo piden: su evidencia va en el payload (`id_status`).
 */
const MOTIVO_OBLIGATORIO: readonly (readonly [OrderStatus, OrderStatus])[] = Object.freeze([
  ['error_transportadora', 'cancelado'] as const,
  ['esperando_abono', 'cancelado'] as const,
  ['despacho_interno', 'cancelado'] as const,
]);

export function requiereMotivo(from: OrderStatus, to: OrderStatus, actor: string): boolean {
  return actor.startsWith('admin:') && MOTIVO_OBLIGATORIO.some(([f, t]) => f === from && t === to);
}

function fail(code: TransitionErrorCode, message: string): TransitionResult {
  return { ok: false, error: { code, message } };
}

export function transicionar(input: TransitionInput): TransitionResult {
  const { from, to, actor } = input;
  if (!isOrderStatus(from) || !isOrderStatus(to)) {
    return fail('UNKNOWN_STATUS', `Estado desconocido: ${String(from)} → ${String(to)}.`);
  }
  if (!isValidActor(actor)) {
    return fail('INVALID_ACTOR', `Actor inválido para order_events: "${actor}".`);
  }
  if (from === to) {
    return fail('SAME_STATE', `El pedido ya está en ${from}.`);
  }
  if (isTerminal(from)) {
    return fail('TERMINAL_STATE', `El estado ${from} es final y no admite cambios.`);
  }
  if (!puedeTransicionar(from, to)) {
    return fail('INVALID_TRANSITION', `Transición no permitida: ${from} → ${to}.`);
  }
  if (requiereMotivo(from, to, actor)) {
    const motivo = input.payload?.['motivo'];
    if (typeof motivo !== 'string' || motivo.trim() === '') {
      return fail('MOTIVO_REQUERIDO', `La transición ${from} → ${to} exige un motivo.`);
    }
  }
  return {
    ok: true,
    event: Object.freeze({
      type: 'status_changed',
      from_status: from,
      to_status: to,
      actor,
      payload: Object.freeze({ ...(input.payload ?? {}) }),
    }),
  };
}

/**
 * Camino más corto de transiciones válidas de `from` a `to` (sin incluir `from`).
 * Sirve a la sincronización con la transportadora cuando el polling se salta
 * estados intermedios: se registra cada paso con `transicionar`. `null` si no hay camino.
 *
 * `allowed` (opcional) restringe los estados por los que puede pasar el camino, incluidos
 * el origen y el destino. La sincronización con la transportadora debe pasar solo las
 * fases de transportadora, para no inventar estados de pago (A1): p. ej. sin `allowed`,
 * `pendiente_pago → enviado_transportadora` pasaría por `pagado`.
 */
export function findTransitionPath(
  from: OrderStatus,
  to: OrderStatus,
  allowed?: Iterable<OrderStatus>,
): OrderStatus[] | null {
  if (!isOrderStatus(from) || !isOrderStatus(to) || from === to) return null;
  const permitted = allowed === undefined ? null : new Set<OrderStatus>(allowed);
  if (permitted && (!permitted.has(from) || !permitted.has(to))) return null;
  const prev = new Map<OrderStatus, OrderStatus>();
  const queue: OrderStatus[] = [from];
  const seen = new Set<OrderStatus>([from]);
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of ORDER_TRANSITIONS[current]) {
      if (seen.has(next) || (permitted && !permitted.has(next))) continue;
      seen.add(next);
      prev.set(next, current);
      if (next === to) {
        const path: OrderStatus[] = [to];
        let step = current;
        while (step !== from) {
          path.unshift(step);
          step = prev.get(step)!;
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/**
 * Corrección manual del estado (D-065): el administrador pone el pedido en el estado real cuando la transportadora o el
 * flujo automático no coinciden con lo que pasó (p. ej. MasterShop marcó «Cancelada» un pedido que sí salió). No es una
 * transición automática: exige motivo, solo aplica a pedidos cuyo dinero ya se confirmó o que ya tienen guía, y no mueve
 * inventario, pagos ni MasterShop.
 */
export const ESTADOS_CORRECCION = ['pagado', 'abono_pagado', 'en_preparacion', 'en_transito', 'entregado', 'devuelto'] as const;

const CORREGIBLES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'pagado',
  'abono_pagado',
  'error_transportadora',
  'despacho_interno',
  'enviado_transportadora',
  'en_preparacion',
  'en_transito',
  'entregado',
  'devuelto',
  'cancelado',
  'reclamacion',
]);

/** Destinos que se pueden elegir para este pedido; vacío si aún debe pasar por los flujos de pago normales. */
export function destinosCorreccion(pedido: { status: string; contraEntrega: boolean; confirmado: boolean }): OrderStatus[] {
  const { status, contraEntrega, confirmado } = pedido;
  if (!confirmado || !isOrderStatus(status) || !CORREGIBLES.has(status)) return [];
  // «Abonado» es de contra entrega y «Pagado» de los demás métodos.
  const ajeno: OrderStatus = contraEntrega ? 'pagado' : 'abono_pagado';
  return ESTADOS_CORRECCION.filter((s) => s !== status && s !== ajeno);
}

export function corregirEstado(entrada: {
  from: OrderStatus;
  to: OrderStatus;
  actor: string;
  motivo: string;
  contraEntrega: boolean;
  confirmado: boolean;
}): TransitionResult {
  const { from, to, actor, contraEntrega, confirmado } = entrada;
  const motivo = entrada.motivo.trim();
  if (!isValidActor(actor) || !actor.startsWith('admin:')) return fail('INVALID_ACTOR', 'La corrección la hace un administrador.');
  if (!motivo) return fail('MOTIVO_REQUERIDO', 'La corrección exige un motivo.');
  if (!destinosCorreccion({ status: from, contraEntrega, confirmado }).includes(to)) {
    return fail('INVALID_TRANSITION', `No se puede corregir de ${from} a ${to}.`);
  }
  return {
    ok: true,
    event: Object.freeze({
      type: 'status_changed',
      from_status: from,
      to_status: to,
      actor: actor as OrderActor,
      payload: Object.freeze({ motivo, correccion_manual: true }),
    }),
  };
}
