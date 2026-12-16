import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/admin/auditoria', () => ({ auditarCambio: vi.fn() }));
vi.mock('../crud/servidor', () => ({ traducirErrorBd: () => ({ mensaje: 'error' }) }));

const { nombreCiudad, guardarDespachoInternoBd } = await import('./despacho-interno-servidor');

describe('despacho interno (D-072)', () => {
  it('muestra los municipios DIVIPOLA con mayúsculas de título', () => {
    expect(nombreCiudad('MEDELLÍN')).toBe('Medellín');
    expect(nombreCiudad('ITAGÜÍ')).toBe('Itagüí');
    expect(nombreCiudad('LA ESTRELLA')).toBe('La Estrella');
    expect(nombreCiudad('EL CARMEN DE VIBORAL')).toBe('El Carmen de Viboral');
  });

  it('rechaza identificadores que no son UUID sin tocar la base', async () => {
    const cliente = { from: vi.fn() };
    const r = await guardarDespachoInternoBd({ cliente: cliente as never, actor: 'u', ip: null, pais: 'CO', ids: ['x'] });
    expect(r.ok).toBe(false);
    expect(cliente.from).not.toHaveBeenCalled();
  });
});
