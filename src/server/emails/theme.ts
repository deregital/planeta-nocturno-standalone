import type { ResolvedInstance } from '@/server/instance/resolve-instance';

import { getTextColorByBg, hslToHex } from '@/lib/get-colors';

export type EmailTheme = {
  name: string;
  /** Color de la productora: barra de arriba, botones y títulos chicos. */
  accent: string;
  onAccent: string;
  /** El mismo tono, casi blanco: fondo de las tarjetas y los datos a copiar. */
  tint: string;
  logoUrl: string | null;
};

export type EmailInstance = Pick<
  ResolvedInstance,
  'name' | 'publicUrl' | 'contactEmail' | 'faviconUrl' | 'hue' | 'saturation'
>;

/**
 * El ícono de la productora, sólo si un cliente de correo lo puede mostrar: Gmail no
 * muestra SVG ni ICO, y una ruta relativa no llega a ningún lado fuera del sitio.
 */
function emailLogoUrl(instance: EmailInstance): string | null {
  const raw = instance.faviconUrl?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw, instance.publicUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (/\.(svg|ico)$/i.test(url.pathname)) return null;
  return url.toString();
}

export function emailTheme(instance: EmailInstance): EmailTheme {
  // Mismo tono que el sitio (`getColors`): el acento es el de 20 % de luz.
  const accent = hslToHex(instance.hue, instance.saturation, 20);
  return {
    name: instance.name,
    accent,
    onAccent: getTextColorByBg(accent) === 'white' ? '#ffffff' : '#000000',
    tint: hslToHex(instance.hue, Math.min(instance.saturation, 70), 95),
    logoUrl: emailLogoUrl(instance),
  };
}
