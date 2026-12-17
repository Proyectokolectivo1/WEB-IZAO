import { describe, expect, it } from 'vitest';
import { ciudadPerteneceARegion } from './geo-bogota';

const cundinamarca = { id: 'r25', codigo: '25' };
const antioquia = { id: 'r05', codigo: '05' };

describe('ciudadPerteneceARegion', () => {
  it('ciudad de la misma región', () => {
    expect(ciudadPerteneceARegion(antioquia, { region_id: 'r05', codigo: '05001' })).toBe(true);
  });
  it('Bogotá se acepta bajo Cundinamarca', () => {
    expect(ciudadPerteneceARegion(cundinamarca, { region_id: 'r11', codigo: '11001' })).toBe(true);
  });
  it('Bogotá no se acepta bajo otro departamento', () => {
    expect(ciudadPerteneceARegion(antioquia, { region_id: 'r11', codigo: '11001' })).toBe(false);
  });
  it('otra ciudad de otra región no pasa por Cundinamarca', () => {
    expect(ciudadPerteneceARegion(cundinamarca, { region_id: 'r05', codigo: '05001' })).toBe(false);
  });
});
