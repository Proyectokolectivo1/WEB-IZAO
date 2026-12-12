/**
 * Credenciales de Sistecrédito (§12.4, §26.3, D-066; guías G-ALI-08/10/12). El panel genera el formulario desde
 * aquí y guarda cifrado en `integration_credentials` (provider `sistecredito`, país `CO`, ambiente). El ambiente
 * decide la cabecera `SCOrigen` (`Staging` / `Production`).
 */
import { validateCredentials } from '@izao/core/contracts';
import type { CredentialSchema, CredentialValidationIssue, Environment } from '@izao/core/contracts';

export const SISTECREDITO_CREDENTIALS: CredentialSchema = {
  provider: 'sistecredito',
  countries: ['CO'],
  environments: ['sandbox', 'production'],
  fields: [
    { key: 'subscription_key', label: 'Llave de suscripción (Ocp-Apim-Subscription-Key)', secret: true, required: true, kind: 'text', help: 'La entrega Sistecrédito.' },
    { key: 'application_key', label: 'Application key (identificador de la tienda, storeId)', secret: true, required: true, kind: 'text' },
    { key: 'application_token', label: 'Application token (identificador del comercio, vendorId)', secret: true, required: true, kind: 'text' },
  ],
};

export interface SistecreditoCredentials {
  ambiente: Environment;
  subscriptionKey: string;
  applicationKey: string;
  applicationToken: string;
}

export type ResultadoCredencialesSistecredito =
  | { ok: true; credenciales: SistecreditoCredentials }
  | { ok: false; problemas: CredentialValidationIssue[] };

const AMBIENTES: readonly Environment[] = SISTECREDITO_CREDENTIALS.environments;

/** Valida contra el esquema. Los problemas nunca incluyen valores. */
export function parseSistecreditoCredentials(values: unknown, ambiente: Environment): ResultadoCredencialesSistecredito {
  if (typeof values !== 'object' || values === null) {
    return { ok: false, problemas: [{ key: '*', code: 'REQUIRED', message: 'Credenciales vacías.' }] };
  }
  if (!AMBIENTES.includes(ambiente)) {
    return { ok: false, problemas: [{ key: '*', code: 'INVALID_OPTION', message: 'Ambiente inválido.' }] };
  }
  const record = values as Record<string, unknown>;
  const problemas = validateCredentials(SISTECREDITO_CREDENTIALS, record);
  if (problemas.length > 0) return { ok: false, problemas };
  const v = (k: string): string => (typeof record[k] === 'string' ? (record[k] as string).trim() : '');
  return {
    ok: true,
    credenciales: {
      ambiente,
      subscriptionKey: v('subscription_key'),
      applicationKey: v('application_key'),
      applicationToken: v('application_token'),
    },
  };
}
