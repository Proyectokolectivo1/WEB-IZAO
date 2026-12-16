/**
 * Matriz de permisos del panel (§24.3). Tabla única módulo→roles y acción→roles.
 *
 * Es código puro, sin dependencias de servidor ni de navegador: la usan el
 * middleware, los layouts, las Server Actions y las pruebas.
 *
 * Regla: lo que no está en la tabla se niega (denegado por defecto).
 */

export const ROLES = ['admin', 'operator'] as const;
export type Rol = (typeof ROLES)[number];

export function esRol(valor: unknown): valor is Rol {
  return typeof valor === 'string' && (ROLES as readonly string[]).includes(valor);
}

export const ETIQUETA_ROL: Record<Rol, string> = {
  admin: 'Administrador',
  operator: 'Operador',
};

export type ModuloDef = {
  /** Texto de la navegación. */
  etiqueta: string;
  /** Ruta del módulo; es también el primer segmento tras `/admin`. */
  ruta: string;
  /** Roles con acceso al módulo (§24.3). */
  roles: readonly Rol[];
  /**
   * `true` cuando el módulo ya existe en el panel. Los demás aparecen en la
   * tabla (para que las rutas futuras ya estén protegidas) pero no en la
   * navegación hasta que su oleada los construya.
   */
  disponible: boolean;
};

const TODOS: readonly Rol[] = ['admin', 'operator'];
const SOLO_ADMIN: readonly Rol[] = ['admin'];

/** Módulos de §24.1 con los roles de §24.3. */
export const MODULOS = {
  inicio: { etiqueta: 'Inicio', ruta: '/admin', roles: TODOS, disponible: true },
  pedidos: { etiqueta: 'Pedidos', ruta: '/admin/pedidos', roles: TODOS, disponible: true },
  garantias: { etiqueta: 'Garantías', ruta: '/admin/garantias', roles: TODOS, disponible: true },
  agente: {
    etiqueta: 'Agente de impresión',
    ruta: '/admin/agente-impresion',
    roles: TODOS,
    disponible: true,
  },
  dashboard: {
    etiqueta: 'Métricas',
    ruta: '/admin/metricas',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  productos: {
    etiqueta: 'Productos',
    ruta: '/admin/productos',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  categorias: {
    etiqueta: 'Categorías',
    ruta: '/admin/categorias',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  catalogo_auxiliar: {
    etiqueta: 'Marcas y atributos',
    ruta: '/admin/atributos',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  colecciones: {
    etiqueta: 'Colecciones',
    ruta: '/admin/colecciones',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  home: { etiqueta: 'Home', ruta: '/admin/home', roles: SOLO_ADMIN, disponible: true },
  banners: { etiqueta: 'Banners', ruta: '/admin/banners', roles: SOLO_ADMIN, disponible: true },
  contenido: {
    etiqueta: 'Contenido',
    ruta: '/admin/contenido',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  resenas: { etiqueta: 'Reseñas', ruta: '/admin/resenas', roles: SOLO_ADMIN, disponible: true },
  descuentos: {
    etiqueta: 'Descuentos',
    ruta: '/admin/descuentos',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  influencers: {
    etiqueta: 'Influencers',
    ruta: '/admin/influencers',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  leads: { etiqueta: 'Leads', ruta: '/admin/leads', roles: SOLO_ADMIN, disponible: true },
  gastos: { etiqueta: 'Gastos', ruta: '/admin/gastos', roles: SOLO_ADMIN, disponible: true },
  clientes: {
    etiqueta: 'Clientes',
    ruta: '/admin/clientes',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  chatbot: { etiqueta: 'Chatbot', ruta: '/admin/chatbot', roles: SOLO_ADMIN, disponible: true },
  whatsapp: {
    etiqueta: 'WhatsApp',
    ruta: '/admin/whatsapp',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  pagos: {
    etiqueta: 'Pagos y países',
    ruta: '/admin/pagos',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  integraciones: {
    etiqueta: 'Integraciones',
    ruta: '/admin/integraciones',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  apariencia: {
    etiqueta: 'Apariencia',
    ruta: '/admin/apariencia',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  usuarios: {
    etiqueta: 'Usuarios',
    ruta: '/admin/usuarios',
    roles: SOLO_ADMIN,
    disponible: true,
  },
  sistema: { etiqueta: 'Sistema', ruta: '/admin/sistema', roles: SOLO_ADMIN, disponible: true },
} as const satisfies Record<string, ModuloDef>;

export type ModuloId = keyof typeof MODULOS;

/**
 * Acciones puntuales dentro de un módulo (§24.3). Las Server Actions verifican
 * la acción con `puede()`, no solo el módulo.
 */
export const ACCIONES = {
  'pedidos.ver': TODOS,
  'pedidos.reenviar_cobro': TODOS,
  /** Contra entrega por WhatsApp (D-064): registrar el abono o continuar sin él, y marcar la gestión. */
  'pedidos.confirmar_abono': TODOS,
  'pedidos.gestion': TODOS,
  'pedidos.reintentar_envio': TODOS,
  'pedidos.reimprimir': TODOS,
  'pedidos.nota': TODOS,
  /** D-070: corregir dirección y contacto antes de que el pedido llegue a la transportadora. */
  'pedidos.editar_direccion': TODOS,
  /** D-070: agregar, quitar o cambiar productos de un pedido contra entrega (mueve dinero y stock). */
  'pedidos.editar_productos': SOLO_ADMIN,
  /** D-072: marcar entregado un pedido que llevó el equipo propio. */
  'pedidos.entregar_interno': TODOS,
  'pedidos.cancelar': SOLO_ADMIN,
  'pedidos.marcar_pagado': SOLO_ADMIN,
  'pedidos.cambiar_estado': SOLO_ADMIN,
  'garantias.gestionar': TODOS,
  /** Plazo, tiempo de respuesta, motivos y textos de la garantía por país (§19): configuración, solo administrador. */
  'garantias.ajustes': SOLO_ADMIN,
  'agente.ver_estado': TODOS,
  'agente.reimprimir': TODOS,
  'agente.pagina_prueba': TODOS,
  /** El operador ve el contacto del cliente solo dentro del pedido (§24.3, §26.2). */
  'clientes.ver_contacto_desde_pedido': TODOS,
  'clientes.gestionar': SOLO_ADMIN,
  /** Crear, editar, archivar y eliminar en productos, categorías, atributos y colecciones. */
  'catalogo.gestionar': SOLO_ADMIN,
  /** Importar y exportar el catálogo (CSV/Excel) y la carga masiva de imágenes (§24.2). */
  'catalogo.importar': SOLO_ADMIN,
  /** Crear, editar, publicar y eliminar páginas y políticas del sitio (§9.5). */
  'contenido.gestionar': SOLO_ADMIN,
  /** Editar, versionar y enviar a aprobación las plantillas de WhatsApp (§13.2). */
  'whatsapp.plantillas': SOLO_ADMIN,
  /** Guardar, activar y probar credenciales cifradas; registrar webhooks de MasterShop (§24.1, §26.3). */
  'integraciones.gestionar': SOLO_ADMIN,
  /** Métodos de pago por país, recargo, abono, tiempos y horario silencioso (§24.1). */
  'pagos.gestionar': SOLO_ADMIN,
  /** Alta de agentes de impresión (token), activarlos/desactivarlos y editar su configuración remota (§24.1). */
  'agente.gestionar': SOLO_ADMIN,
  /** Crear, editar, activar, eliminar y generar lotes de códigos de descuento (§17.1, §24.1). */
  'descuentos.gestionar': SOLO_ADMIN,
  /** Fichas de influencers y su reporte (§17.2, §24.1). */
  'influencers.gestionar': SOLO_ADMIN,
  /** Activar a Iza, modelos, presupuesto, instrucciones, bienvenida y límites; leer las conversaciones (§20.6, §24.1). */
  'chatbot.gestionar': SOLO_ADMIN,
  /** Ver y exportar los leads de los pop-ups: son datos personales captados con consentimiento (§9.3, §24.1). */
  'leads.gestionar': SOLO_ADMIN,
  /** Moderar reseñas, escribir las de Izao, destacar en el home y borrar spam (§9.6, §24.1). */
  'resenas.gestionar': SOLO_ADMIN,
  /** Orden, activación y contenido de las secciones del home por país (§8.5, §24.1). */
  'home.gestionar': SOLO_ADMIN,
  /** Crear, editar, ordenar, programar, activar y borrar banners (carrusel, intermedio y de categoría) por país (§9.1, §24.1). */
  'banners.gestionar': SOLO_ADMIN,
  /** Reintentar un job fallido de las colas desde Sistema (§24.1). Ver colas, errores y auditoría exige el módulo. */
  'sistema.reintentar_job': SOLO_ADMIN,
  /** Colores, tipografía, logo y favicon, globales o por país (§8, §24.1). */
  'apariencia.gestionar': SOLO_ADMIN,
  /** Crear usuarios del panel, cambiar rol/estado, restablecer contraseña (§24.1). */
  'usuarios.gestionar': SOLO_ADMIN,
  /** Registrar, editar y borrar gastos manuales y sus categorías; exportarlos (§22, §24.1). */
  'gastos.gestionar': SOLO_ADMIN,
  /** Exportar el dashboard a Excel; ver las métricas exige el módulo `dashboard` (§21, §24.3). */
  'metricas.exportar': SOLO_ADMIN,
} as const satisfies Record<string, readonly Rol[]>;

export type AccionId = keyof typeof ACCIONES;

/** ¿El rol puede entrar al módulo? Un rol desconocido nunca puede. */
export function puedeAccederModulo(rol: Rol | null | undefined, modulo: ModuloId): boolean {
  if (!rol || !esRol(rol)) return false;
  return (MODULOS[modulo].roles as readonly Rol[]).includes(rol);
}

/** ¿El rol puede ejecutar la acción? */
export function puede(rol: Rol | null | undefined, accion: AccionId): boolean {
  if (!rol || !esRol(rol)) return false;
  return (ACCIONES[accion] as readonly Rol[]).includes(rol);
}

/** Módulos que el rol ve en la navegación (existentes y permitidos). */
export function modulosVisibles(
  rol: Rol | null | undefined,
): { id: ModuloId; etiqueta: string; ruta: string }[] {
  return (Object.keys(MODULOS) as ModuloId[])
    .filter((id) => MODULOS[id].disponible && puedeAccederModulo(rol, id))
    .map((id) => ({ id, etiqueta: MODULOS[id].etiqueta, ruta: MODULOS[id].ruta }));
}

/**
 * Páginas de `/admin` que no son un módulo de negocio y le sirven a cualquier
 * sesión completa (aviso de falta de permiso).
 */
const RUTAS_COMUNES = new Set(['/admin/sin-permiso']);

/**
 * Módulo al que pertenece una ruta de `/admin/**` o `/api/admin/**`.
 * Devuelve `null` si la ruta no corresponde a ningún módulo conocido: el
 * llamador debe tratarla como solo-administrador (denegado por defecto).
 */
export function moduloDeRuta(pathname: string): ModuloId | null {
  const limpia = normalizar(pathname);
  if (limpia === '/admin' || RUTAS_COMUNES.has(limpia)) return 'inicio';
  const segmento = limpia.split('/')[2];
  if (!segmento) return 'inicio';
  for (const id of Object.keys(MODULOS) as ModuloId[]) {
    const ruta = MODULOS[id].ruta;
    if (ruta === '/admin') continue;
    if (ruta.split('/')[2] === segmento) return id;
  }
  return null;
}

/** ¿Puede el rol ver esta ruta? Las rutas sin módulo exigen rol `admin`. */
export function puedeVerRuta(rol: Rol | null | undefined, pathname: string): boolean {
  if (!rol || !esRol(rol)) return false;
  const modulo = moduloDeRuta(pathname);
  if (modulo === null) return rol === 'admin';
  return puedeAccederModulo(rol, modulo);
}

/**
 * Quita el prefijo `/api` y las barras finales, y descarta los intentos de
 * salirse del árbol (`..`, doble barra) para que no engañen a la comparación.
 */
function normalizar(pathname: string): string {
  let ruta = pathname.split('?')[0] ?? '';
  ruta = ruta.replace(/\/{2,}/g, '/');
  if (ruta.startsWith('/api/admin')) ruta = ruta.slice('/api'.length);
  if (ruta.length > 1) ruta = ruta.replace(/\/+$/, '');
  if (ruta.split('/').includes('..')) return '/admin/__invalida__';
  return ruta;
}
