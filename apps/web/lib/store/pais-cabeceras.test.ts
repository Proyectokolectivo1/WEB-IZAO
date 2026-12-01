import { describe, expect, it } from 'vitest';
import { paisPorCabeceras } from './pais';

const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe('paisPorCabeceras', () => {
  it('toma CO y EC de la geolocalización del proxy', () => {
    expect(paisPorCabeceras(h({ 'cf-ipcountry': 'EC' }))).toBe('ec');
    expect(paisPorCabeceras(h({ 'x-vercel-ip-country': 'co' }))).toBe('co');
    expect(paisPorCabeceras(h({ 'x-country-code': ' EC ' }))).toBe('ec');
  });
  it('otro país o sin cabecera devuelve null (se usa Colombia)', () => {
    expect(paisPorCabeceras(h({ 'cf-ipcountry': 'US' }))).toBeNull();
    expect(paisPorCabeceras(h({}))).toBeNull();
  });
});
