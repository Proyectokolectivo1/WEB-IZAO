import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (f: unknown) => f }));
vi.mock('@/lib/auth/supabase/servicio', () => ({ crearClienteServicio: vi.fn() }));
vi.mock('./checkout-datos', () => ({ usarSupabase: () => false }));

const { filtrarVisibles } = await import('./visibilidad');

describe('visibilidad de países (D-074)', () => {
  it('oculta el país apagado y conserva el orden', () => {
    expect(filtrarVisibles([{ country_code: 'CO', storefront_visible: true }, { country_code: 'EC', storefront_visible: false }])).toEqual(['co']);
    expect(filtrarVisibles([{ country_code: 'CO', storefront_visible: true }, { country_code: 'EC', storefront_visible: true }])).toEqual(['co', 'ec']);
  });

  it('Colombia nunca se oculta y sin fila el país se muestra', () => {
    expect(filtrarVisibles([{ country_code: 'CO', storefront_visible: false }])).toEqual(['co', 'ec']);
    expect(filtrarVisibles([])).toEqual(['co', 'ec']);
  });
});
