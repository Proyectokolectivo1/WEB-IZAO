'use client';

import { useActionState } from 'react';
import { ESTADO_INICIAL, type ResultadoAccion } from '@/lib/admin/crud/comun';
import type { FormularioPais } from '@/lib/admin/pagos/ajustes-servidor';
import { ETIQUETA_MODO_DESCUENTO, MODOS_DESCUENTO } from '@/lib/admin/pagos/ajustes';
import { CampoSelect } from './CampoSelect';
import { CampoTexto } from './CampoTexto';

/** Ajustes del país: contra entrega, recargo de financiación, tiempos, horario silencioso y alertas. */
export function FormularioAjustesPais({
  pais,
  moneda,
  inicial,
  accion,
}: {
  pais: 'CO' | 'EC';
  moneda: 'COP' | 'USD';
  inicial: FormularioPais;
  accion: (previo: ResultadoAccion, datos: FormData) => Promise<ResultadoAccion>;
}) {
  const [estado, enviar, pendiente] = useActionState(accion, ESTADO_INICIAL);
  const errores = estado.ok ? {} : (estado.errores ?? {});
  const unidad = moneda === 'COP' ? 'COP, sin decimales' : 'USD, hasta 2 decimales';

  return (
    <form action={enviar} className="adm-form adm-form-ancho" noValidate>
      <input type="hidden" name="pais" value={pais} />
      {!estado.ok && estado.mensaje ? (
        <p className="adm-alerta" role="alert">
          {estado.mensaje}
        </p>
      ) : null}
      {estado.ok && estado.mensaje ? (
        <p className="adm-ok" role="status">
          {estado.mensaje}
        </p>
      ) : null}

      <fieldset className="adm-fieldset">
        <legend>Tienda</legend>
        {pais === 'CO' ? (
          <p className="adm-suave">Colombia es el país por defecto: su tienda siempre está visible.</p>
        ) : (
          <CampoSelect
            id="storefront_visible"
            name="storefront_visible"
            etiqueta="Visible en la tienda"
            defaultValue={inicial.storefront_visible ? 'si' : 'no'}
            ayuda="Oculta, el país desaparece del selector de país, del pie, del sitemap y de los buscadores, y quien entre a su dirección va a Colombia. El panel sigue funcionando igual."
            error={errores.storefront_visible}
            opciones={[
              { valor: 'si', etiqueta: 'Sí, se muestra a los clientes' },
              { valor: 'no', etiqueta: 'No, oculta' },
            ]}
          />
        )}
      </fieldset>

      <fieldset className="adm-fieldset">
        <legend>Contra entrega</legend>
        <label className="adm-check">
          <input type="checkbox" name="cod_enabled" defaultChecked={inicial.cod_enabled} />
          Contra entrega habilitada en este país
        </label>
        {errores.cod_enabled ? <p className="adm-error-campo">{errores.cod_enabled}</p> : null}
        <CampoSelect
          id="cod_deposit_required"
          name="cod_deposit_required"
          etiqueta="Abono antes del envío"
          defaultValue={inicial.cod_deposit_required ? 'si' : 'no'}
          opciones={[
            { valor: 'si', etiqueta: 'Encendido: un asesor acuerda el abono por WhatsApp' },
            { valor: 'no', etiqueta: 'Apagado: el pedido pasa directo a MasterShop' },
          ]}
          ayuda="Apagado, el cliente paga todo al recibir: el pedido se confirma solo, sin mensaje de WhatsApp ni asesor."
          error={errores.cod_deposit_required}
        />
        <CampoTexto
          id="cod_checkout_button_label"
          name="cod_checkout_button_label"
          etiqueta="Texto del botón de compra con contra entrega"
          defaultValue={inicial.cod_checkout_button_label}
          ayuda="Déjalo vacío para usar el de siempre: «Confirmar pedido contra entrega» con abono o «Comprar ahora y pagar al recibir» sin abono. Máximo 60 caracteres."
          error={errores.cod_checkout_button_label}
        />
        <CampoTexto
          id="cod_deposit_amount"
          name="cod_deposit_amount"
          etiqueta={`Abono (${unidad})`}
          inputMode="decimal"
          defaultValue={inicial.cod_deposit_amount}
          ayuda="Escribe 0 si no se cobra abono: el asesor igual confirma por WhatsApp y la tienda no muestra la línea del abono."
          error={errores.cod_deposit_amount}
        />
        <CampoTexto
          id="cod_min_collect_amount"
          name="cod_min_collect_amount"
          etiqueta={`Recaudo mínimo (${unidad})`}
          inputMode="decimal"
          defaultValue={inicial.cod_min_collect_amount}
          ayuda="Valor mínimo que debe cobrar la transportadora al entregar."
          error={errores.cod_min_collect_amount}
        />
        <CampoTexto
          id="cod_link_ttl_hours"
          name="cod_link_ttl_hours"
          etiqueta="Vigencia del link de pago del abono (horas)"
          inputMode="numeric"
          defaultValue={inicial.cod_link_ttl_hours}
          ayuda="Ya no afecta a los pedidos nuevos: la contra entrega se confirma por WhatsApp, sin link y sin vencimiento."
          error={errores.cod_link_ttl_hours}
        />
        <CampoTexto
          id="cod_reminder_hours"
          name="cod_reminder_hours"
          etiqueta="Recordatorios (horas después de crear el pedido)"
          defaultValue={inicial.cod_reminder_hours}
          ayuda="Ya no se envían recordatorios: un asesor atiende cada pedido por WhatsApp."
          error={errores.cod_reminder_hours}
        />
        <div className="adm-fila">
          <CampoTexto
            id="cod_quiet_hours_start"
            name="cod_quiet_hours_start"
            etiqueta="Horario silencioso: desde"
            type="time"
            defaultValue={inicial.cod_quiet_hours_start}
            error={errores.cod_quiet_hours_start}
          />
          <CampoTexto
            id="cod_quiet_hours_end"
            name="cod_quiet_hours_end"
            etiqueta="Horario silencioso: hasta"
            type="time"
            defaultValue={inicial.cod_quiet_hours_end}
            error={errores.cod_quiet_hours_end}
          />
        </div>
        <p className="adm-suave adm-chico">
          En ese horario no se envían recordatorios por WhatsApp: se corren al final del horario si todavía queda al menos una hora de vigencia.
        </p>
        <CampoTexto
          id="cod_resend_max"
          name="cod_resend_max"
          etiqueta="Máximo de reenvíos manuales del cobro por pedido"
          inputMode="numeric"
          defaultValue={inicial.cod_resend_max}
          ayuda="0 = no se permite reenviar el cobro desde el pedido."
          error={errores.cod_resend_max}
        />
      </fieldset>

      <fieldset className="adm-fieldset">
        <legend>Recargo de financiación (%)</legend>
        <div className="adm-fila">
          <CampoTexto
            id="surcharge_addi"
            name="surcharge_addi"
            etiqueta="Addi"
            inputMode="decimal"
            defaultValue={inicial.surcharge_addi}
            error={errores.surcharge_addi}
          />
          <CampoTexto
            id="surcharge_sistecredito"
            name="surcharge_sistecredito"
            etiqueta="Sistecrédito"
            inputMode="decimal"
            defaultValue={inicial.surcharge_sistecredito}
            error={errores.surcharge_sistecredito}
          />
        </div>
        <p className="adm-suave adm-chico">Vacío = sin recargo. El cálculo lo hace el servidor al crear el pedido.</p>
      </fieldset>

      <fieldset className="adm-fieldset">
        <legend>Tiempos de reserva</legend>
        <CampoTexto
          id="pending_payment_ttl_minutes"
          name="pending_payment_ttl_minutes"
          etiqueta="Tiempo para pagar en línea (minutos)"
          inputMode="numeric"
          defaultValue={inicial.pending_payment_ttl_minutes}
          error={errores.pending_payment_ttl_minutes}
        />
        <CampoTexto
          id="manual_order_ttl_hours"
          name="manual_order_ttl_hours"
          etiqueta="Reserva de pedidos de pago manual (horas)"
          inputMode="numeric"
          defaultValue={inicial.manual_order_ttl_hours}
          error={errores.manual_order_ttl_hours}
        />
      </fieldset>

      <fieldset className="adm-fieldset">
        <legend>Moneda y transportadora</legend>
        {pais === 'CO' ? (
          <input type="hidden" name="fx_rate_to_cop" value="" />
        ) : (
          <CampoTexto
            id="fx_rate_to_cop"
            name="fx_rate_to_cop"
            etiqueta="Tasa de cambio (pesos colombianos por 1 USD)"
            inputMode="decimal"
            defaultValue={inicial.fx_rate_to_cop}
            ayuda="Solo se usa para consolidar las métricas en pesos. Vacío = pendiente de definir."
            error={errores.fx_rate_to_cop}
          />
        )}
        <CampoSelect
          id="carrier_provider"
          name="carrier_provider"
          etiqueta="Transportadora integrada"
          defaultValue={inicial.carrier_provider === '' ? (pais === 'CO' ? 'mastershop' : 'ninguna') : inicial.carrier_provider}
          opciones={
            pais === 'CO'
              ? [{ valor: 'mastershop', etiqueta: 'MasterShop' }]
              : [
                  { valor: 'ninguna', etiqueta: 'Ninguna (los envíos se gestionan aparte)' },
                  { valor: 'mastershop', etiqueta: 'MasterShop' },
                ]
          }
          ayuda={
            pais === 'CO'
              ? 'Colombia envía siempre con MasterShop; esta opción no se puede quitar.'
              : inicial.sin_vinculo > 0 && inicial.carrier_provider !== 'mastershop'
              ? `Antes de activarla: ${inicial.sin_vinculo} ${inicial.sin_vinculo === 1 ? 'variante publicada no tiene' : 'variantes publicadas no tienen'} el vínculo con MasterShop de este país.`
              : inicial.sin_vinculo > 0
                ? `Atención: ${inicial.sin_vinculo} ${inicial.sin_vinculo === 1 ? 'variante publicada no tiene' : 'variantes publicadas no tienen'} el vínculo con MasterShop de este país; esos pedidos no podrán crearse en la transportadora.`
                : 'Cada país usa su propia cuenta de MasterShop (llave en Integraciones) y sus propios vínculos de producto.'
          }
          error={errores.carrier_provider}
        />
        <CampoSelect
          id="carrier_auto_confirm"
          name="carrier_auto_confirm"
          etiqueta="Confirmar automáticamente en la transportadora"
          defaultValue={inicial.carrier_auto_confirm ? 'si' : 'no'}
          opciones={[
            { valor: 'si', etiqueta: 'Sí, confirmar apenas se cree el envío' },
            { valor: 'no', etiqueta: 'No, lo confirmo yo en MasterShop' },
          ]}
          ayuda="Con «No», el pedido se crea en MasterShop pero queda sin confirmar hasta que tú lo confirmes allá."
          error={errores.carrier_auto_confirm}
        />
        <CampoSelect
          id="carrier_discount_mode"
          name="carrier_discount_mode"
          etiqueta="Cómo se envía el descuento a la transportadora"
          defaultValue={inicial.carrier_discount_mode}
          opciones={MODOS_DESCUENTO.map((m) => ({ valor: m, etiqueta: ETIQUETA_MODO_DESCUENTO[m] }))}
          ayuda="Hace que el total del pedido en MasterShop coincida con lo que pagó el cliente."
          error={errores.carrier_discount_mode}
        />
        <CampoTexto
          id="carrier_wallet_low_balance"
          name="carrier_wallet_low_balance"
          etiqueta={`Alerta de saldo bajo de la billetera de la transportadora (${unidad})`}
          inputMode="decimal"
          defaultValue={inicial.carrier_wallet_low_balance}
          ayuda={
            inicial.tiene_transportadora
              ? `Se avisa cuando el saldo baja de este valor. Vacío = sin alerta.${inicial.saldo_billetera ? ` Último saldo leído: ${inicial.saldo_billetera}.` : ''}`
              : 'Este país aún no tiene transportadora conectada.'
          }
          error={errores.carrier_wallet_low_balance}
        />
        <CampoTexto
          id="auto_print_max_shipping_rate"
          name="auto_print_max_shipping_rate"
          etiqueta={`Flete máximo para imprimir la guía automáticamente (${unidad})`}
          inputMode="decimal"
          defaultValue={inicial.auto_print_max_shipping_rate}
          ayuda="Si el flete que cobra la transportadora supera este valor, la guía no se imprime sola: el pedido queda con un aviso para que llames al cliente y la imprimas desde el detalle. Vacío = sin límite. Un cambio no afecta los pedidos que ya quedaron retenidos."
          error={errores.auto_print_max_shipping_rate}
        />
      </fieldset>

      <div className="adm-acciones">
        <button type="submit" className="adm-boton" disabled={pendiente}>
          {pendiente ? 'Guardando…' : 'Guardar ajustes del país'}
        </button>
      </div>
    </form>
  );
}
