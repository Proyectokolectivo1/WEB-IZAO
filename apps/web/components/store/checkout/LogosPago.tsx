/**
 * Marcas de los medios de pago en la lista de métodos del checkout. Excepción aprobada por el dueño a la regla 7
 * (D-071): solo aquí, en la elección del método de pago, para que el cliente reconozca cómo va a pagar. Son
 * insignias sencillas dibujadas en SVG, decorativas (`aria-hidden`): el nombre del método ya está en el texto.
 */
import type { MetodoCheckout } from '@/lib/store/checkout/tipos';
import { LOGO_SISTECREDITO } from './logo-sistecredito';

const CAJA = 'inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-[4px] border';
const BLANCO = { backgroundColor: '#fff', borderColor: 'rgba(0,0,0,0.12)' };

function Visa() {
  return (
    <span className={CAJA} style={BLANCO}>
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
        <text x="20" y="16.5" textAnchor="middle" fontSize="11" fontWeight="900" fontStyle="italic" fill="#1A1F71" letterSpacing="0.3">
          VISA
        </text>
      </svg>
    </span>
  );
}

function Mastercard() {
  return (
    <span className={CAJA} style={BLANCO}>
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
        <circle cx="16" cy="12" r="7" fill="#EB001B" />
        <circle cx="24" cy="12" r="7" fill="#F79E1B" />
        <path d="M20 6.26a7 7 0 0 1 0 11.48 7 7 0 0 1 0-11.48z" fill="#FF5F00" />
      </svg>
    </span>
  );
}

function Amex() {
  return (
    <span className={CAJA} style={{ backgroundColor: '#1F72CD', borderColor: '#1F72CD' }}>
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
        <text x="20" y="15.5" textAnchor="middle" fontSize="8" fontWeight="800" fill="#fff" letterSpacing="0.4">
          AMEX
        </text>
      </svg>
    </span>
  );
}

function Pse() {
  return (
    <span className={CAJA} style={BLANCO}>
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
        <circle cx="20" cy="12" r="9" fill="#0B4F8A" />
        <text x="20" y="15" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#fff">
          PSE
        </text>
      </svg>
    </span>
  );
}

function Nequi() {
  return (
    <span className={CAJA} style={{ backgroundColor: '#200020', borderColor: '#200020' }}>
      <svg viewBox="0 0 40 24" width="40" height="24" aria-hidden="true">
        <text x="20" y="15.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">
          nequi
        </text>
        <rect x="9" y="6.5" width="2" height="2" fill="#DA0081" />
      </svg>
    </span>
  );
}

function Insignia({ texto, fondo, color, ancho = 'w-16' }: { texto: string; fondo: string; color: string; ancho?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-6 ${ancho} shrink-0 items-center justify-center rounded-[4px] px-1.5 text-[0.75rem] font-extrabold leading-none tracking-tight`}
      style={{ backgroundColor: fondo, color }}
    >
      {texto}
    </span>
  );
}

/** Logos que acompañan a cada método. `null` si el método no lleva marcas (contra entrega, WhatsApp). */
export function LogosPago({ metodo }: { metodo: MetodoCheckout }) {
  switch (metodo) {
    case 'wompi':
      return (
        <span className="flex flex-wrap items-center justify-end gap-1" aria-hidden="true">
          <Visa />
          <Mastercard />
          <Pse />
          {/* En pantallas angostas se muestran tres para no tapar el nombre del método. */}
          <span className="hidden sm:contents">
            <Amex />
            <Nequi />
          </span>
        </span>
      );
    case 'addi':
      return <Insignia texto="addi" fondo="#0045FF" color="#fff" ancho="w-12" />;
    case 'sistecredito':
      // Logo real de la marca (azul y verde) sobre blanco; el amarillo anterior no coincidía con Sistecrédito.
      return (
        <span className="inline-flex h-6 shrink-0 items-center rounded-[4px] border px-1.5" style={BLANCO} aria-hidden="true">
          <img src={LOGO_SISTECREDITO} alt="" width={93} height={12} className="block h-3 w-auto" />
        </span>
      );
    default:
      return null;
  }
}
