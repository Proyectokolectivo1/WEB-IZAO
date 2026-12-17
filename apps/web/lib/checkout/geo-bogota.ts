/**
 * Bogotá D.C. en la división político-administrativa (DIVIPOLA) es una «región» propia (código 11) con una sola ciudad
 * (11001), pero la gente la busca dentro de Cundinamarca (25), igual que MasterShop. Esta regla solo vale para
 * presentar y aceptar la ubicación; el pedido guarda la región real de la ciudad (Bogotá, D.C.).
 */
export const CODIGO_REGION_CUNDINAMARCA = '25';
export const CODIGO_CIUDAD_BOGOTA = '11001';

/** ¿Se acepta esta ciudad para la región elegida? Normal: la ciudad es de esa región; o Bogotá bajo Cundinamarca. */
export function ciudadPerteneceARegion(
  elegida: { id: string; codigo: string | null },
  ciudad: { region_id: string; codigo: string | null },
): boolean {
  if (ciudad.region_id === elegida.id) return true;
  return elegida.codigo === CODIGO_REGION_CUNDINAMARCA && ciudad.codigo === CODIGO_CIUDAD_BOGOTA;
}
