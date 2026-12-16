'use client';

import type { ResumenCheckout } from '@/lib/store/checkout/logica';
import type { ConfigCheckout, MetodoCheckout } from '@/lib/store/checkout/tipos';
import { TC } from '@/lib/store/textos-checkout';
import { LogosPago } from './LogosPago';

interface Props {
  config: ConfigCheckout;
  resumen: ResumenCheckout;
  valor: MetodoCheckout | '';
  error?: string;
  onElegir: (m: MetodoCheckout) => void;
  precio: (v: bigint | string) => string;
}

/** Formatea «10» → «10 %» y «10.5» → «10,5 %» a partir del texto del panel. */
function pctTexto(pct: string | undefined): string | null {
  if (!pct) return null;
  return pct.replace('.', ',');
}

/** Métodos activos del país, en el orden del panel. Los no disponibles se ven apagados con su razón. */
export function MetodosPago({ config, resumen, valor, error, onElegir, precio }: Props) {
  const enLinea = config.metodos.find((m) => m.method === 'wompi') ?? config.metodos.find((m) => m.method !== 'cod') ?? null;

  if (config.metodos.length === 0) {
    return (
      <div className="rounded-card bg-bg p-4">
        <p className="text-[0.9375rem]">{TC.checkout.metodosVacios}</p>
      </div>
    );
  }

  return (
    <fieldset aria-describedby={error ? 'metodo-error' : undefined} id="metodo">
      <legend className="solo-lectores">{TC.checkout.pasos.pago}</legend>
      {/* Lista compacta: un solo bloque con filas separadas; el detalle se abre solo en el método elegido. */}
      <div className="overflow-hidden rounded-card border border-line bg-bg">
        {config.metodos.map((m, i) => {
          const d = resumen.disponibilidad[m.method];
          const disponible = d ? d.disponible : true;
          const id = `metodo-${m.method}`;
          const pct = m.method === 'addi' || m.method === 'sistecredito' ? pctTexto(config.recargoFinanciacion[m.method]) : null;
          const razon = !disponible
            ? d?.motivo === 'COD_BELOW_MINIMUM'
              ? TC.checkout.contraEntregaMinimo(enLinea?.nombre ?? null)
              : TC.checkout.metodoNoDisponible
            : null;
          const elegido = valor === m.method;
          const abono = m.method === 'cod' && disponible && config.codConAbono && BigInt(config.codAbono) > 0n;
          const detalle = m.descripcion || pct || abono || razon;
          return (
            <div key={m.method} className={`${i > 0 ? 'border-t border-line' : ''} ${elegido ? 'bg-surface' : ''}`}>
              <label
                htmlFor={id}
                className={`flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ink ${
                  disponible ? '' : 'cursor-not-allowed opacity-70'
                }`}
              >
                <input
                  id={id}
                  type="radio"
                  name="metodo"
                  value={m.method}
                  checked={elegido}
                  disabled={!disponible}
                  onChange={() => onElegir(m.method)}
                  aria-describedby={detalle ? `${id}-detalle` : undefined}
                  className="size-5 shrink-0 accent-ink"
                />
                <span className="flex-1 shrink-0 font-semibold">{m.nombre}</span>
                <LogosPago metodo={m.method} />
              </label>
              {detalle ? (
                <div
                  id={`${id}-detalle`}
                  className={`${elegido || !disponible ? 'flex' : 'solo-lectores'} flex-col gap-1 px-4 pb-3 pl-12 text-[0.875rem] text-ink/80`}
                >
                  {m.descripcion ? <span>{m.descripcion}</span> : null}
                  {pct ? <span>{TC.resumen.recargo(pct)}</span> : null}
                  {abono ? (
                    <span>
                      {TC.resumen.abono}: {precio(config.codAbono)}
                    </span>
                  ) : null}
                  {razon ? <span className="text-ink">{razon}</span> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? (
        <p id="metodo-error" className="pt-2 text-[0.875rem] text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
