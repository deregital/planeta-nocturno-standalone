import { z } from 'zod';

/** Tope de enlaces por usuario (por ahora). */
export const MAX_USER_LINKS = 5;

/** Largo máximo del nombre que le pone el usuario a un enlace. */
export const MAX_USER_LINK_LABEL = 40;

/** Un enlace tal como se muestra en la barra de arriba y en los perfiles. */
export type UserLinkView = {
  id: string;
  url: string;
  label: string | null;
  title: string | null;
  icon: string | null;
};

/**
 * Agrega https:// si el usuario pegó el enlace sin protocolo
 * ("drive.google.com/..."). Devuelve el texto recortado si ya tenía uno.
 */
export function normalizeLinkUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** Dominio sin "www." para mostrar cuando no hay nombre ni título. */
export function linkHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Lo que se lee en el tooltip y el aria-label del enlace. */
export function userLinkDisplayName(
  link: Pick<UserLinkView, 'url' | 'label' | 'title'>,
): string {
  return link.label || link.title || linkHostname(link.url);
}

export const userLinkInputSchema = z.object({
  url: z
    .string()
    .transform(normalizeLinkUrl)
    .pipe(
      z.url({
        protocol: /^https?$/,
        error: 'Pegá un enlace válido (https://...)',
      }),
    ),
  label: z
    .string()
    .trim()
    .max(MAX_USER_LINK_LABEL, {
      error: `El nombre puede tener hasta ${MAX_USER_LINK_LABEL} caracteres`,
    })
    .transform((value) => value || null)
    .nullish(),
});

export const userLinksInputSchema = z
  .array(userLinkInputSchema)
  .max(MAX_USER_LINKS, {
    error: `Podés tener hasta ${MAX_USER_LINKS} enlaces`,
  });

export type UserLinkInput = z.input<typeof userLinkInputSchema>;
