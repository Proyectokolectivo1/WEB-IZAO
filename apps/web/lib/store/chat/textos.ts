/**
 * Microcopy del widget de Iza (§8.6, §20.1): valores por defecto del seed. La bienvenida por país, las instrucciones y el
 * presupuesto salen de `chat_settings` (panel /admin/chatbot). Nada aquí afirma originalidad, autenticidad ni afiliación
 * con marcas (regla 7).
 */
export const TI = {
  nombre: 'Iza',
  lanzador: 'Habla con Iza',
  burbuja: '¿Tiene dudas sobre este aroma? Pregúntele a Iza.',
  cerrarBurbuja: 'Cerrar el aviso',
  tuMensaje: 'Tú',
  izaDice: 'Iza',
  cargando: 'Preparando el chat…',
  panelTitulo: 'Iza, su asesora',
  cerrar: 'Cerrar el chat',
  bienvenidaDefecto: 'Hola, soy Iza, asesora de Izao. Cuénteme para quién es el perfume y le muestro opciones.',
  sugerencias: ['Para regalar', 'Aromas frescos', '¿Cómo funciona el contra entrega?'],
  sugerenciasEtiqueta: 'Preguntas frecuentes',
  escribe: 'Escriba su mensaje',
  enviar: 'Enviar',
  contador: (n: number, max: number) => `${n} de ${max}`,
  pensando: 'Iza está escribiendo…',
  anuncioRespuesta: 'Iza respondió',
  asesor: 'Hablar con un asesor',
  asesorNota: '(se abre en otra pestaña)',
  mensajeAsesor: (contexto: string) => `Hola, vengo del chat con Iza.${contexto ? ` Quería saber: ${contexto}` : ''}`,
  tarjeta: { comprarAhora: 'Comprar ahora', comprar: 'Agregar al bolso', agregado: 'Agregado al bolso', verDetalle: 'Ver detalle', agotado: 'Agotado por ahora', finalizar: 'Finalizar compra' },
  productoActual: (nombre: string) => `Está viendo ${nombre}. Pregúnteme lo que desee sobre este aroma.`,
  preguntaProducto: '¿Qué me puede contar de este aroma?',
  /** Mientras Cloudflare verifica la conexión antes del primer mensaje. */
  verificando: 'Verificando la conexión… Si aparece una casilla, márquela para continuar.',
  estados: {
    agotado: 'Iza no está disponible en este momento. Un asesor le atiende por WhatsApp.',
    desactivado: 'Iza no está disponible en este momento. Un asesor le atiende por WhatsApp.',
    limite: 'Ha enviado muchos mensajes seguidos. Espere unos minutos o hable con un asesor.',
    sesionLlena: 'Llegamos al límite de esta conversación. Un asesor puede continuar por WhatsApp.',
    entradaLarga: (max: number) => `Su mensaje es muy largo; escríbalo en menos de ${max} caracteres.`,
    bot: 'No pudimos verificar su conexión. Recargue la página e inténtelo de nuevo, o escríbanos por WhatsApp.',
    /** Falló el modelo: la persona sigue por WhatsApp con un asesor. */
    proveedor: 'Iza no está disponible en este momento. Un asesor le atiende por WhatsApp.',
    proveedorSinAsesor: 'Iza no está disponible en este momento. Inténtelo de nuevo en unos minutos.',
    error: 'Algo no salió bien. Inténtelo de nuevo o hable con un asesor.',
    red: 'Se cortó la conexión. Revise su internet e inténtelo de nuevo.',
  },
} as const;
