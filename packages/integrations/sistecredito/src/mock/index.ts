/** Utilidades de prueba de Sistecrédito, sin red. Valores ficticios; nunca usar en producción. */
export const VALORES_SISTECREDITO_PRUEBA = {
  subscription_key: 'llave-suscripcion-ficticia-0001',
  application_key: 'application-key-ficticia-0001',
  application_token: 'application-token-ficticio-0001',
} as const;

/** Respuesta de creación/consulta con la forma de G-ALI-12. */
export function respuestaSistecredito(c: {
  id?: string;
  invoice: string;
  estado?: string;
  valor?: number;
  urlPago?: string | null;
  codeResponse?: string;
}) {
  return {
    errorCode: 0,
    message: 'Petición realizada con éxito',
    country: 'co',
    data: {
      _id: c.id ?? '649c9772e676c45adaab7f7d',
      invoice: c.invoice,
      transactionStatus: c.estado ?? 'Pending',
      currency: 'COP',
      value: c.valor ?? 110000,
      paymentMethodResponse: {
        statusResponse: c.estado ?? 'Pending',
        codeResponse: c.codeResponse ?? '1',
        paymentRedirectUrl: c.urlPago === undefined ? 'https://pago.sistecredito.test/abc' : (c.urlPago ?? ''),
      },
    },
  };
}

export interface FetchFalso {
  fetch: typeof fetch;
  llamadas: { url: string; init: RequestInit | undefined }[];
}

/** Devuelve las respuestas en orden; la última se repite. */
export function fetchFalso(...respuestas: { status?: number; body: unknown }[]): FetchFalso {
  const llamadas: FetchFalso['llamadas'] = [];
  const f = (async (url: unknown, init?: RequestInit) => {
    llamadas.push({ url: String(url), init });
    const r = respuestas[Math.min(llamadas.length, respuestas.length) - 1];
    if (!r) throw new TypeError('red deshabilitada en pruebas');
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fetch: f, llamadas };
}
