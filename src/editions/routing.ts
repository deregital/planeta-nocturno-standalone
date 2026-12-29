import type { Edition } from '@/editions/types';

/** Prefijo interno de las pantallas propias: nunca aparece en una URL pública. */
const EDITION_SCREENS_PREFIX = '/ed';

export type EditionRoute =
  | { type: 'default' }
  | { type: 'hidden' }
  | { type: 'screen'; pathname: string };

/**
 * Qué pantalla atiende una URL pública según la edition: la de siempre, una
 * propia (hay que reescribir a `pathname`) o ninguna, si escribieron a mano la
 * ruta interna.
 */
export function resolveEditionRoute(
  edition: Edition,
  pathname: string,
): EditionRoute {
  const segments = toSegments(pathname);

  if (`/${decode(segments[0] ?? '')}` === EDITION_SCREENS_PREFIX) {
    return { type: 'hidden' };
  }

  const hasScreen =
    edition.screensFolder !== null &&
    edition.screens.some((screen) => matchesScreen(screen, segments));
  if (!hasScreen) return { type: 'default' };

  return {
    type: 'screen',
    pathname: [EDITION_SCREENS_PREFIX, edition.screensFolder, ...segments].join(
      '/',
    ),
  };
}

function matchesScreen(screen: string, segments: string[]) {
  const expected = toSegments(screen);
  return (
    expected.length === segments.length &&
    expected.every(
      (segment, index) =>
        /^\[[^\]]+\]$/.test(segment) || segment === segments[index],
    )
  );
}

function toSegments(pathname: string) {
  return pathname.split('/').filter(Boolean);
}

function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
