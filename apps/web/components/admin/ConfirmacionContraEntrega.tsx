'use client';

import { useId, useState, useTransition } from 'react';
import { formatMoney, money, type CurrencyCode } from '@izao/core/money';
import { ETIQUETA_GESTION, GESTIONES_WHATSAPP, leerAbono, type GestionWhatsapp } from '@/lib/admin/pedidos/cobro';

type Respuesta = { ok: boolean; mensaje?: string };

/**
 * Cierre de un pedido contra entrega (D-064): escribir al cliente, marcar la gestión, registrar el abono o continuar
 * sin él. Los montos que se muestran son una vista previa: el servidor los vuelve a calcular.
 */
export function ConfirmacionContraEntrega({
  total,
  abonoSugerido,
  moneda,
  gestion,
  enlaceWhatsapp,
  puedeConfirmar,
  puedeReenviar,
  puedeGestionar,
  confirmar,
  reenviar,
  cambiarGestion,
}: {
  /** Monto en unidad menor, como texto. */
  total: string;
  /** En unidad mayor, para el campo. */
  abonoSugerido: string;
  moneda: CurrencyCode;
  gestion: GestionWhatsapp;
  enlaceWhatsapp: string | null;
  puedeConfirmar: boolean;
  puedeReenviar: boolean;
  puedeGestionar: boolean;
  confirmar: (abono: string, referencia: string) => Promise<Respuesta>;
  reenviar: () => Promise<Respuesta>;
  cambiarGestion: (gestion: string) => Promise<Respuesta>;
}) {
  const idAbono = useId();
  const idReferencia = useId();
  const idGestion = useId();
  const [abono, setAbono] = useState(abonoSugerido);
  const [referencia, setReferencia] = useState('');
  const [paso, setPaso] = useState<'ninguno' | 'abono' | 'sin_abono'>('ninguno');
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pendiente, iniciar] = useTransition();

  const dinero = (m: bigint) => formatMoney(money(m, moneda));
  const valor = leerAbono(abono, moneda);
  const valido = valor !== null && valor > 0n && valor < BigInt(total);

  function ejecutar(accion: () => Promise<Respuesta>) {
    iniciar(async () => {
      const r = await accion();
      setAviso({ ok: r.ok, texto: r.mensaje ?? (r.ok ? 'Listo.' : 'No se pudo completar la acción.') });
      setPaso('ninguno');
    });
  }

  return (
    <div>
      <div className="adm-acciones">
        {enlaceWhatsapp ? (
          <a
            className="adm-enlace-boton"
            href={enlaceWhatsapp}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              if (puedeGestionar && gestion !== 'en_gestion') ejecutar(() => cambiarGestion('en_gestion'));
            }}
          >
            Escribir por WhatsApp
          </a>
        ) : null}
        {puedeReenviar ? (
          <button type="button" className="adm-boton adm-boton-secundario" disabled={pendiente} onClick={() => ejecutar(reenviar)}>
            Reenviar mensaje
          </button>
        ) : null}
      </div>

      {puedeGestionar ? (
        <div className="adm-campo">
          <label htmlFor={idGestion} className="adm-etiqueta">
            Gestión del cliente
          </label>
          <select
            id={idGestion}
            className="adm-input"
            value={gestion}
            disabled={pendiente}
            onChange={(e) => {
              const nueva = e.target.value;
              ejecutar(() => cambiarGestion(nueva));
            }}
          >
            {GESTIONES_WHATSAPP.map((g) => (
              <option key={g} value={g}>
                {ETIQUETA_GESTION[g]}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {puedeConfirmar ? (
        <>
          <div className="adm-campo">
            <label htmlFor={idAbono} className="adm-etiqueta">
              Valor que abonó el cliente ({moneda})
            </label>
            <input
              id={idAbono}
              className="adm-input"
              inputMode="decimal"
              value={abono}
              onChange={(e) => {
                setAbono(e.target.value);
                setPaso('ninguno');
              }}
              autoComplete="off"
            />
            <p className="adm-suave adm-chico" role="status">
              {valido
                ? `Se cobrará al entregar: ${dinero(BigInt(total) - valor)}`
                : `Escribe un valor mayor que cero y menor que ${dinero(BigInt(total))}.`}
            </p>
          </div>
          <div className="adm-campo">
            <label htmlFor={idReferencia} className="adm-etiqueta">
              Medio o referencia del abono (opcional)
            </label>
            <input
              id={idReferencia}
              className="adm-input"
              value={referencia}
              maxLength={200}
              onChange={(e) => setReferencia(e.target.value)}
              autoComplete="off"
            />
          </div>

          {paso === 'ninguno' ? (
            <div className="adm-acciones">
              <button type="button" className="adm-boton" disabled={!valido || pendiente} onClick={() => setPaso('abono')}>
                Confirmar abono y despachar
              </button>
              <button type="button" className="adm-boton adm-boton-secundario" disabled={pendiente} onClick={() => setPaso('sin_abono')}>
                Continuar sin abono
              </button>
            </div>
          ) : (
            <div className="adm-alerta" role="alertdialog" aria-label="Confirmar pedido contra entrega">
              <p>
                {paso === 'abono' && valido
                  ? `Se registra un abono de ${dinero(valor)} y la transportadora cobrará ${dinero(BigInt(total) - valor)} al entregar.`
                  : `Sin abono: la transportadora cobrará el total, ${dinero(BigInt(total))}, al entregar.`}{' '}
                El pedido pasa a MasterShop. No se puede deshacer.
              </p>
              <div className="adm-acciones">
                <button
                  type="button"
                  className="adm-boton"
                  disabled={pendiente || (paso === 'abono' && !valido)}
                  onClick={() => ejecutar(() => confirmar(paso === 'abono' ? abono : '0', referencia))}
                >
                  {pendiente ? 'Procesando…' : 'Sí, confirmar'}
                </button>
                <button type="button" className="adm-boton adm-boton-secundario" disabled={pendiente} onClick={() => setPaso('ninguno')}>
                  Volver
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}

      {aviso ? (
        <p className={aviso.ok ? 'adm-ok' : 'adm-alerta'} role={aviso.ok ? 'status' : 'alert'}>
          {aviso.texto}
        </p>
      ) : null}
    </div>
  );
}
