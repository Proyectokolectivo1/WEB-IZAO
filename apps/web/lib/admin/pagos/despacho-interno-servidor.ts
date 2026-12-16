import 'server-only';
/**
 * Despacho interno (D-072): ciudades del país que entrega el equipo propio. Sus pedidos pasan a `despacho_interno` en
 * `carrier.create` y nunca se crean en MasterShop. Se guarda en `country_settings.internal_dispatch_city_ids`.
 */
import { auditarCambio } from '@/lib/admin/auditoria';
import type { Cliente } from '../catalogo/taxonomias-servidor';
import { traducirErrorBd } from '../crud/servidor';
import type { PaisAjustes } from './ajustes';

export type CiudadInterna = { id: string; nombre: string; region: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_CIUDADES_INTERNAS = 100;

/** Nombre legible: los municipios vienen en mayúsculas (DIVIPOLA). */
export function nombreCiudad(n: string): string {
  return n
    .toLocaleLowerCase('es')
    .replace(/(^|[\s(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase('es'))
    .replace(/\b(De|Del|La|Las|Los|El|Y)\b/g, (m) => m.toLocaleLowerCase('es'))
    .replace(/^(\p{L})/u, (m) => m.toLocaleUpperCase('es'));
}

async function detalle(cliente: Cliente, pais: PaisAjustes, ids: readonly string[]): Promise<CiudadInterna[]> {
  if (ids.length === 0) return [];
  const { data, error } = await cliente.from('cities').select('id, name, regions!inner(name, country_code)').in('id', ids).eq('regions.country_code', pais);
  if (error) throw new Error('No se pudieron leer las ciudades.');
  return ((data ?? []) as unknown as { id: string; name: string; regions: { name: string } }[])
    .map((c) => ({ id: c.id, nombre: nombreCiudad(c.name), region: c.regions.name }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

export async function leerDespachoInterno(cliente: Cliente, pais: PaisAjustes): Promise<CiudadInterna[]> {
  const { data, error } = await cliente.from('country_settings').select('internal_dispatch_city_ids').eq('country_code', pais).maybeSingle();
  if (error) throw new Error('No se pudo leer el despacho interno.');
  const ids = ((data as { internal_dispatch_city_ids?: string[] } | null)?.internal_dispatch_city_ids ?? []).map(String);
  return detalle(cliente, pais, ids);
}

export async function guardarDespachoInternoBd(args: {
  cliente: Cliente;
  actor: string;
  ip: string | null;
  pais: PaisAjustes;
  ids: unknown;
}): Promise<{ ok: true; mensaje: string; ciudades: CiudadInterna[] } | { ok: false; mensaje: string }> {
  const { cliente, pais } = args;
  if (!Array.isArray(args.ids) || args.ids.some((x) => typeof x !== 'string' || !UUID.test(x))) {
    return { ok: false, mensaje: 'Lista de ciudades no válida.' };
  }
  const ids = [...new Set(args.ids as string[])];
  if (ids.length > MAX_CIUDADES_INTERNAS) return { ok: false, mensaje: `Máximo ${MAX_CIUDADES_INTERNAS} ciudades.` };
  const ciudades = await detalle(cliente, pais, ids);
  if (ciudades.length !== ids.length) return { ok: false, mensaje: 'Alguna ciudad no pertenece a este país. Recarga la página.' };

  const { data: previa } = await cliente.from('country_settings').select('internal_dispatch_city_ids').eq('country_code', pais).maybeSingle();
  const { error } = await cliente.from('country_settings').update({ internal_dispatch_city_ids: ids }).eq('country_code', pais);
  if (error) return { ok: false, mensaje: traducirErrorBd(error).mensaje };
  await auditarCambio({
    actor: args.actor,
    accion: 'pagos.despacho_interno_actualizado',
    entidad: 'country_settings',
    entidadId: pais,
    ip: args.ip,
    diff: {
      antes: ((previa as { internal_dispatch_city_ids?: string[] } | null)?.internal_dispatch_city_ids ?? []).length,
      despues: ciudades.map((c) => c.nombre),
    },
  });
  return {
    ok: true,
    mensaje: ids.length === 0 ? 'Sin ciudades de despacho interno: todos los pedidos van a la transportadora.' : 'Ciudades de despacho interno guardadas.',
    ciudades,
  };
}
