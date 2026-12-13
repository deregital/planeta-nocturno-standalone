// Lectura del título y los íconos de una página, sin red: la parte que se
// puede probar sola (`npm run test:link-preview`). La búsqueda en sí está en
// src/server/services/linkPreview.ts.

/** Largo máximo del título guardado. */
const MAX_TITLE = 80;

export type IconCandidate = {
  /** URL absoluta (o data URL) del ícono. */
  href: string;
  rel: 'icon' | 'apple-touch-icon';
  /** Lado más grande declarado en `sizes`, si lo declara. */
  size: number | null;
  type: string | null;
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity[0] === '#') {
        const code =
          entity[1] === 'x' || entity[1] === 'X'
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    },
  );
}

/** Atributos de una etiqueta (`<link rel="icon" href=...>`), en minúsculas. */
function parseAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern =
    /([a-z_:][-a-z0-9_:.]*)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/gi;
  // Saltea el nombre de la etiqueta.
  const body = tag.replace(/^<\s*[a-z]+/i, '').replace(/\/?>$/, '');
  for (const match of body.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    let value = match[2] ?? '';
    if (value.startsWith('"') || value.startsWith("'")) {
      value = value.slice(1, -1);
    }
    if (!(name in attributes)) attributes[name] = decodeHtmlEntities(value);
  }
  return attributes;
}

function parseSize(sizes: string | undefined): number | null {
  if (!sizes) return null;
  let largest: number | null = null;
  for (const token of sizes.toLowerCase().split(/\s+/)) {
    const match = /^(\d+)x(\d+)$/.exec(token);
    if (!match) continue;
    const side = Math.max(Number(match[1]), Number(match[2]));
    if (largest === null || side > largest) largest = side;
  }
  return largest;
}

function resolveHref(href: string, baseUrl: string): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (/^data:image\//i.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed, baseUrl);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Título e íconos declarados en el HTML. `pageUrl` es la URL final de la
 * página (después de las redirecciones), para resolver rutas relativas.
 */
export function parseLinkPreviewHtml(
  html: string,
  pageUrl: string,
): { title: string | null; icons: IconCandidate[] } {
  // Sólo importa el <head>; si no cierra, se lee lo que haya.
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd === -1 ? html : html.slice(0, headEnd);

  let baseUrl = pageUrl;
  const baseTag = /<base\b[^>]*>/i.exec(head);
  if (baseTag) {
    const href = parseAttributes(baseTag[0]).href;
    const resolved = href ? resolveHref(href, pageUrl) : null;
    if (resolved && !resolved.startsWith('data:')) baseUrl = resolved;
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head);
  let title: string | null = null;
  if (titleMatch) {
    const text = decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim();
    if (text) {
      title =
        text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text;
    }
  }

  const icons: IconCandidate[] = [];
  for (const match of head.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = parseAttributes(match[0]);
    const relTokens = (attributes.rel ?? '').toLowerCase().split(/\s+/);
    const rel = relTokens.includes('icon')
      ? 'icon'
      : relTokens.some((token) => token.startsWith('apple-touch-icon'))
        ? 'apple-touch-icon'
        : null;
    if (!rel || !attributes.href) continue;
    const href = resolveHref(attributes.href, baseUrl);
    if (!href) continue;
    icons.push({
      href,
      rel,
      size: parseSize(attributes.sizes),
      type: attributes.type?.toLowerCase() ?? null,
    });
  }

  return { title, icons: rankIconCandidates(icons) };
}

/**
 * Ordena los íconos del más conveniente al menos: se muestran a 20-32px, así
 * que conviene uno chico (pesa poco) pero no menor a 32px. Los de Apple son
 * grandes (180px): van al final.
 */
export function rankIconCandidates(icons: IconCandidate[]): IconCandidate[] {
  const score = (icon: IconCandidate) => {
    let value = icon.rel === 'icon' ? 0 : 100;
    if (icon.type === 'image/svg+xml' || /\.svg(\?|$)/i.test(icon.href)) {
      return value; // Escala a cualquier tamaño y suele pesar poco.
    }
    if (icon.size === null) value += 10;
    else if (icon.size < 32) value += 20 + (32 - icon.size);
    else value += Math.min(icon.size - 32, 90) / 10;
    return value;
  };
  return icons
    .map((icon, index) => ({ icon, index, score: score(icon) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map(({ icon }) => icon);
}

/**
 * Tipo de imagen según los primeros bytes; null si no es una imagen que el
 * navegador muestre. No se confía en el Content-Type del sitio.
 */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x00, 0x00, 0x01, 0x00)) return 'image/x-icon';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  const text = new TextDecoder()
    .decode(bytes.subarray(0, 512))
    .replace(/^﻿/, '')
    .trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg\b/i.test(text)) {
    return 'image/svg+xml';
  }
  return null;
}

/**
 * Si la página redirigió a otro sitio (por ejemplo, un Drive privado manda al
 * login de Google), su título y sus íconos son los del login: no sirven.
 * "www." no cuenta como otro sitio.
 */
export function isSameSite(originalUrl: string, finalUrl: string): boolean {
  const host = (url: string) =>
    new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  try {
    return host(originalUrl) === host(finalUrl);
  } catch {
    return false;
  }
}
