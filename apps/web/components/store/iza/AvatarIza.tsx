/**
 * Avatar de Iza: el logo de la marca (`public/marca/izao-avatar.webp`) en un círculo. Decorativo (`aria-hidden`); el
 * nombre accesible lo da el botón o el título que lo contiene.
 */
export function AvatarIza({ tamano = 40 }: { tamano?: number }) {
  return (
    <img
      src="/marca/izao-avatar.webp"
      alt=""
      width={tamano}
      height={tamano}
      aria-hidden="true"
      className="shrink-0 rounded-full border border-ink/20 bg-surface object-cover"
      style={{ width: tamano, height: tamano }}
    />
  );
}
