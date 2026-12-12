/**
 * GET /api/admin/pedidos/nuevos?desde=<ISO>: pedidos creados desde el cursor, para la alerta sonora del panel.
 * Sin `desde` solo entrega el cursor inicial (no avisa pedidos anteriores). Solo lectura.
 */
import { NextResponse } from 'next/server';
import { adminParaApiDe } from '@/lib/admin/crud/servidor';
import { ESTADOS_SIN_AVISO, MARGEN_MS, type RespuestaNuevos } from '@/lib/admin/pedidos/avisos';
import { dinero } from '@/lib/admin/pedidos/detalle-servidor';
import { ETIQUETA_ESTADO_PEDIDO, ETIQUETA_METODO_PAGO } from '@/lib/admin/pedidos/etiquetas';
import { crearClienteServicio } from '@/lib/auth/supabase/servicio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SIN_CACHE = { 'cache-control': 'no-store' };

export async function GET(request: Request) {
  const admin = await adminParaApiDe('pedidos', 'pedidos.ver');
  if (admin instanceof NextResponse) return admin;
  const desde = Date.parse(new URL(request.url).searchParams.get('desde') ?? '');
  const ahora = new Date().toISOString();
  if (Number.isNaN(desde)) return NextResponse.json({ cursor: ahora, pedidos: [] } satisfies RespuestaNuevos, { headers: SIN_CACHE });

  const { data, error } = await crearClienteServicio()
    .from('orders')
    .select('id, number, country_code, currency_code, total_customer, payment_method, status, shipping_city_name, created_at, paid_at')
    // Un pago en línea se avisa al pagarse (`paid_at`), no al crearse.
    .or(`created_at.gt.${new Date(desde - MARGEN_MS).toISOString()},paid_at.gt.${new Date(desde - MARGEN_MS).toISOString()}`)
    .not('status', 'in', `(${ESTADOS_SIN_AVISO.join(',')})`)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) return NextResponse.json({ error: 'lectura' }, { status: 500, headers: SIN_CACHE });

  const filas = data ?? [];
  const respuesta: RespuestaNuevos = {
    // El cursor es el último momento entregado; sin pedidos no se mueve.
    cursor: new Date(Math.max(desde, ...filas.flatMap((f) => [Date.parse(f.created_at), f.paid_at ? Date.parse(f.paid_at) : 0]))).toISOString(),
    pedidos: filas.map((f) => ({
      id: f.id,
      numero: f.number,
      pais: f.country_code,
      total: dinero(Number(f.total_customer), f.currency_code),
      metodo: ETIQUETA_METODO_PAGO[f.payment_method] ?? f.payment_method,
      estado: ETIQUETA_ESTADO_PEDIDO[f.status] ?? f.status,
      ciudad: f.shipping_city_name,
      creado: f.created_at,
    })),
  };
  return NextResponse.json(respuesta, { headers: SIN_CACHE });
}
