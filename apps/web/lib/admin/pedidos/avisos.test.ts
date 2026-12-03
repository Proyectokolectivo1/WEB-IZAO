import { describe, expect, it } from 'vitest';
import { sinAvisar, type PedidoNuevo } from './avisos';

const pedido = (id: string) => ({ id }) as PedidoNuevo;

describe('sinAvisar', () => {
  it('avisa cada pedido una sola vez', () => {
    const vistos = new Set<string>();
    expect(sinAvisar(vistos, [pedido('a')])).toHaveLength(1);
    expect(sinAvisar(vistos, [pedido('a'), pedido('b')]).map((p) => p.id)).toEqual(['b']);
  });
});
