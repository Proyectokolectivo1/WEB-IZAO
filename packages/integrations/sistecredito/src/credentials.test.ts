import { describe, expect, it } from 'vitest';
import { maskedPreview } from '@izao/core/contracts';
import { SISTECREDITO_CREDENTIALS, parseSistecreditoCredentials } from './credentials';
import { VALORES_SISTECREDITO_PRUEBA as VALIDAS } from './mock';

const CLAVES = ['subscription_key', 'application_key', 'application_token'] as const;

describe('credenciales de Sistecrédito (§12.4, D-066)', () => {
  it('esquema: CO, ambos ambientes y las tres llaves secretas', () => {
    expect(SISTECREDITO_CREDENTIALS.countries).toEqual(['CO']);
    expect(SISTECREDITO_CREDENTIALS.environments).toEqual(['sandbox', 'production']);
    expect(SISTECREDITO_CREDENTIALS.fields.map((f) => f.key)).toEqual([...CLAVES]);
    expect(SISTECREDITO_CREDENTIALS.fields.every((f) => f.secret)).toBe(true);
  });

  it('acepta valores completos y recorta espacios', () => {
    const r = parseSistecreditoCredentials({ ...VALIDAS, application_key: `  ${VALIDAS.application_key} ` }, 'sandbox');
    expect(r.ok && r.credenciales.applicationKey).toBe(VALIDAS.application_key);
  });

  it('exige los obligatorios y rechaza desconocidos, ambiente inválido y entrada vacía', () => {
    const r = parseSistecreditoCredentials({}, 'production');
    expect(!r.ok && r.problemas.map((p) => p.key).sort()).toEqual([...CLAVES].sort());
    expect(parseSistecreditoCredentials({ ...VALIDAS, otro: '1' }, 'sandbox').ok).toBe(false);
    expect(parseSistecreditoCredentials(VALIDAS, 'staging' as never).ok).toBe(false);
    expect(parseSistecreditoCredentials(null, 'sandbox').ok).toBe(false);
  });

  it('vista enmascarada sin secretos completos', () => {
    const texto = JSON.stringify(maskedPreview(SISTECREDITO_CREDENTIALS, VALIDAS));
    for (const k of CLAVES) expect(texto).not.toContain(VALIDAS[k]);
  });
});
