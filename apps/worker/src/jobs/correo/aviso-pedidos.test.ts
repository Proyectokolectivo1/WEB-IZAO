import { describe, expect, it, vi } from 'vitest';
import { avisarPedidosNuevos, type DepsAvisoCorreo, type PedidoAviso } from './aviso-pedidos.js';

const pedido: PedidoAviso = { id: 'p1', numero: 'IZ-CO-000001', pais: 'CO', moneda: 'COP', total: 89900n, metodo: 'cod', cliente: 'Ana', telefono: '+573000000000', ciudad: 'Cali', direccion: 'Calle 1', productos: [{ nombre: 'Perfume', cantidad: 2 }] };

function deps(parcial: Partial<DepsAvisoCorreo> = {}) {
  return {
    urlSitio: 'https://ejemplo.test',
    config: async () => ({ usuario: 'a@ejemplo.test', clave: 'x', destinatarios: 'b@ejemplo.test' }),
    pendientes: async () => [pedido],
    enviar: vi.fn(async () => {}),
    marcar: vi.fn(async () => {}),
    ...parcial,
  } satisfies DepsAvisoCorreo;
}

describe('aviso de pedidos por correo', () => {
  it('envía el detalle y marca el pedido', async () => {
    const d = deps();
    expect(await avisarPedidosNuevos(d)).toEqual({ enviados: 1, errores: 0 });
    expect(d.enviar).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('IZ-CO-000001'), expect.stringContaining('2 × Perfume'));
    expect(d.marcar).toHaveBeenCalledWith('p1');
  });

  it('sin credencial no hace nada y si falla el envío no marca', async () => {
    const sin = deps({ config: async () => null });
    expect(await avisarPedidosNuevos(sin)).toEqual({ enviados: 0, errores: 0 });
    expect(sin.enviar).not.toHaveBeenCalled();
    const falla = deps({ enviar: vi.fn(async () => Promise.reject(new Error('smtp'))) });
    expect(await avisarPedidosNuevos(falla)).toEqual({ enviados: 0, errores: 1 });
    expect(falla.marcar).not.toHaveBeenCalled();
  });
});
