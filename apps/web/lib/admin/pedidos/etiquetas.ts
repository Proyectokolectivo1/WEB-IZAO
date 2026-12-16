/** Textos de estados de pedido y de mensajes para el panel (sin dependencias de servidor). */

export const ETIQUETA_ESTADO_PEDIDO: Record<string, string> = {
  pendiente_pago: 'Pendiente de pago',
  pago_rechazado: 'Pago rechazado',
  expirado: 'Expirado',
  esperando_abono: 'Por confirmar (contra entrega)',
  abandonado: 'Abandonado',
  pendiente_manual: 'Pendiente manual',
  pagado: 'Pagado',
  abono_pagado: 'Abonado',
  error_transportadora: 'Error de transportadora',
  enviado_transportadora: 'Enviado a transportadora',
  despacho_interno: 'Despacho interno',
  en_preparacion: 'Alistando pedido',
  en_transito: 'En transporte',
  entregado: 'Entregado',
  devuelto: 'Devuelto',
  cancelado: 'Cancelado',
  reclamacion: 'Reclamación',
  requiere_reembolso: 'Requiere reembolso',
};

export const ETIQUETA_METODO_PAGO: Record<string, string> = {
  wompi: 'Pago completo (Wompi)',
  addi: 'Addi',
  sistecredito: 'Sistecrédito',
  cod: 'Contra entrega',
  manual: 'Manual',
};

export const ETIQUETA_MENSAJE: Record<string, string> = {
  queued: 'En cola',
  sent: 'Enviado',
  delivered: 'Entregado',
  read: 'Leído',
  failed: 'Falló',
};

export const ETIQUETA_EVENTO: Record<string, string> = {
  status_changed: 'Cambio de estado',
  cobro_reenvio_solicitado: 'Reenvío del mensaje solicitado',
  reintento_envio_solicitado: 'Reintento de envío a MasterShop',
  nota_interna: 'Nota interna',
  stock_devuelto: 'Stock devuelto al inventario',
  stock_retenido: 'Stock retenido: el paquete ya salió con la transportadora',
  alerta: 'Alerta',
};

/** Motivos de `alerta` con texto propio en la línea de tiempo; los demás se muestran tal cual. */
export const ETIQUETA_ALERTA: Record<string, string> = {
  abono_sobre_confirmado: 'El cliente pagó un link anterior después de confirmar a mano: hay que devolverle ese dinero',
  link_wompi_vivo: 'Hay un link de pago anterior aún activo: si el cliente lo paga, habrá que devolverle ese dinero',
  plantilla_no_activa: 'No se envió el mensaje: la plantilla de WhatsApp no está aprobada',
  reembolso_manual_pendiente: 'Reembolso manual pendiente',
  impresion_manual_requerida: 'Imprimir la guía a mano: el flete supera el umbral',
  error_transportadora: 'Error de transportadora',
  cancelada_con_guia: 'MasterShop lo marcó como cancelado, pero ya tiene guía: no se canceló. Revísalo en MasterShop',
};

export const ETIQUETA_IMPRESION: Record<string, string> = {
  queued: 'En cola',
  claimed: 'Imprimiendo',
  printed: 'Impresa',
  failed: 'Falló',
  cancelled: 'Cancelada',
};

export const ETIQUETA_TIPO_IMPRESION: Record<string, string> = {
  label: 'Etiqueta',
  packing_list: 'Lista de empaque',
  test_page: 'Página de prueba',
};
