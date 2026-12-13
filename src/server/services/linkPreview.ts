import 'server-only';

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

import {
  isSameSite,
  parseLinkPreviewHtml,
  sniffImageMime,
} from '@/lib/links/link-preview-html';

// Título e ícono de la página de un enlace del usuario. La URL la escribe el
// usuario y la pide nuestro servidor: sin cuidado serviría para leer la red
// interna (SSRF). Por eso sólo http(s) a los puertos 80/443, ninguna IP
// privada (tampoco después de resolver el nombre ni en una redirección), un
// tope de tiempo y de bytes, y nunca se lanza: sin ícono, la barra muestra uno
// genérico.

/** Tope de toda la búsqueda (página + ícono). */
const TOTAL_TIMEOUT_MS = 6000;
/** Tope de cada pedido. */
const REQUEST_TIMEOUT_MS = 4000;
const MAX_REDIRECTS = 4;
/** Del HTML sólo importa el <head>. */
const MAX_HTML_BYTES = 512 * 1024;
/** El ícono va guardado en la base y viaja con la barra de arriba. */
export const MAX_ICON_BYTES = 32 * 1024;
/**
 * Lo que se baja del ícono antes de achicarlo: hay sitios que declaran como
 * favicon una imagen de más de 1000px (80 KB o más).
 */
const MAX_ICON_DOWNLOAD_BYTES = 1024 * 1024;
/** Lado del ícono achicado: se muestra a 20px, 64 alcanza para pantallas 3x. */
const ICON_SIDE = 64;
/** Una imagen hasta este peso se guarda tal cual, sin achicarla. */
const ICON_KEEP_AS_IS_BYTES = 8 * 1024;
/** Íconos declarados que se prueban antes de ir a /favicon.ico. */
const MAX_ICON_ATTEMPTS = 3;

const USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreview/1.0)';

export type LinkPreview = { title: string | null; icon: string | null };

const blockedAddresses = new net.BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "esta" red
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local (metadata de las nubes)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast y reservadas, hasta 255.255.255.255
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64: lleva una IPv4 adentro
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // privadas
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

/** IP a la que el servidor no debe conectarse por pedido de un usuario. */
export function isBlockedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 0) return true;
  if (family === 6) {
    // ::ffff:10.0.0.1 es una IPv4 escrita como IPv6.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return isBlockedAddress(mapped[1]);
    if (/^::ffff:/i.test(address)) return true;
    return blockedAddresses.check(address, 'ipv6');
  }
  return blockedAddresses.check(address, 'ipv4');
}

/** El lookup de los pedidos: resuelve el nombre y rechaza las IPs privadas. */
const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) {
      callback(error, '', 0);
      return;
    }
    if (
      addresses.length === 0 ||
      addresses.some(({ address }) => isBlockedAddress(address))
    ) {
      callback(
        Object.assign(new Error(`Dirección no permitida: ${hostname}`), {
          code: 'EBLOCKED',
        }),
        '',
        0,
      );
      return;
    }
    if (options.all) {
      (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(
        null,
        addresses,
      );
      return;
    }
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** URL que se puede pedir: http(s), puerto 80/443 y sin IP privada literal. */
export function isFetchableUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '80' && url.port !== '443') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return !isBlockedAddress(host);
  return host.includes('.') && !/\.(local|internal|localhost)$/i.test(host);
}

type FetchResult = { url: string; contentType: string; body: Buffer };

function requestOnce(
  url: URL,
  accept: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ status: number; location?: string } & Omit<FetchResult, 'url'>> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        signal,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          'user-agent': USER_AGENT,
          accept,
          'accept-language': 'es-AR,es;q=0.9,en;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({
            status,
            location: response.headers.location,
            contentType: '',
            body: Buffer.alloc(0),
          });
          return;
        }

        const encoding = (response.headers['content-encoding'] ?? '')
          .toString()
          .toLowerCase();
        const options = { maxOutputLength: maxBytes };
        const stream =
          encoding === 'gzip'
            ? response.pipe(zlib.createGunzip(options))
            : encoding === 'deflate'
              ? response.pipe(zlib.createInflate(options))
              : encoding === 'br'
                ? response.pipe(zlib.createBrotliDecompress(options))
                : response;

        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          request.destroy();
          resolve({
            status,
            contentType: (response.headers['content-type'] ?? '').toString(),
            body: Buffer.concat(chunks).subarray(0, maxBytes),
          });
        };
        stream.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // Del HTML alcanza con el principio; un ícono más grande se descarta.
          if (size >= maxBytes) finish();
        });
        stream.on('end', finish);
        stream.on('error', (error) => {
          if (size > 0) finish();
          else if (!done) reject(error);
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

/** GET siguiendo redirecciones, revisando cada destino. */
async function safeFetch(
  value: string,
  accept: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<FetchResult | null> {
  let current = value;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (!isFetchableUrl(current)) return null;
    const result = await requestOnce(
      new URL(current),
      accept,
      maxBytes,
      signal,
    );
    if (result.status >= 300 && result.status < 400) {
      if (!result.location) return null;
      current = new URL(result.location, current).toString();
      continue;
    }
    if (result.status < 200 || result.status >= 300) return null;
    return { url: current, contentType: result.contentType, body: result.body };
  }
  return null;
}

/** Achica la imagen a ICON_SIDE×ICON_SIDE en PNG; null si no se puede leer. */
async function shrinkIcon(bytes: Buffer): Promise<Buffer | null> {
  try {
    const { default: sharp } = await import('sharp');
    return await sharp(bytes, {
      animated: false,
      limitInputPixels: 4096 * 4096,
    })
      .resize(ICON_SIDE, ICON_SIDE, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

/**
 * El ícono como data URL para guardar. Uno chico va tal cual; uno grande se
 * achica (los .ico no: sharp no los lee, y se guardan sólo si entran).
 */
export async function iconDataUrl(bytes: Buffer): Promise<string | null> {
  if (bytes.length === 0) return null;
  const mime = sniffImageMime(bytes);
  if (!mime) return null;

  const keepAsIs =
    mime === 'image/x-icon' || mime === 'image/svg+xml'
      ? bytes.length <= MAX_ICON_BYTES
      : bytes.length <= ICON_KEEP_AS_IS_BYTES;
  if (keepAsIs) return `data:${mime};base64,${bytes.toString('base64')}`;
  if (mime === 'image/x-icon') return null;

  const shrunk = await shrinkIcon(bytes);
  if (!shrunk || shrunk.length > MAX_ICON_BYTES) return null;
  return `data:image/png;base64,${shrunk.toString('base64')}`;
}

function dataUrlIcon(href: string): Promise<string | null> {
  const match = /^data:(image\/[a-z0-9.+-]+)(;base64)?,([\s\S]*)$/i.exec(href);
  if (!match) return Promise.resolve(null);
  const bytes = match[2]
    ? Buffer.from(match[3], 'base64')
    : Buffer.from(decodeURIComponent(match[3]));
  if (bytes.length > MAX_ICON_DOWNLOAD_BYTES) return Promise.resolve(null);
  return iconDataUrl(bytes);
}

async function fetchIcon(
  href: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (href.startsWith('data:')) return dataUrlIcon(href);
  // Uno más que el tope: si llega a ese tamaño, es demasiado grande.
  const result = await safeFetch(
    href,
    'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5',
    MAX_ICON_DOWNLOAD_BYTES + 1,
    signal,
  ).catch(() => null);
  if (!result || result.body.length > MAX_ICON_DOWNLOAD_BYTES) return null;
  return iconDataUrl(result.body);
}

/**
 * Título e ícono de la página. Nunca lanza: lo que no se pudo leer vuelve en
 * null.
 */
export async function fetchLinkPreview(url: string): Promise<LinkPreview> {
  if (!isFetchableUrl(url)) return { title: null, icon: null };
  const signal = AbortSignal.timeout(TOTAL_TIMEOUT_MS);

  try {
    let title: string | null = null;
    const iconHrefs: string[] = [];

    const page = await safeFetch(
      url,
      'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      MAX_HTML_BYTES,
      signal,
    ).catch(() => null);

    if (
      page &&
      isSameSite(url, page.url) &&
      /html|xml/i.test(page.contentType || 'text/html')
    ) {
      const parsed = parseLinkPreviewHtml(page.body.toString('utf8'), page.url);
      title = parsed.title;
      iconHrefs.push(
        ...parsed.icons.slice(0, MAX_ICON_ATTEMPTS).map((icon) => icon.href),
      );
    }
    // El de siempre, del sitio que escribió el usuario (no del login al que
    // pudo haber redirigido).
    iconHrefs.push(new URL('/favicon.ico', url).toString());

    for (const href of new Set(iconHrefs)) {
      if (signal.aborted) break;
      const icon = await fetchIcon(href, signal);
      if (icon) return { title, icon };
    }
    return { title, icon: null };
  } catch {
    return { title: null, icon: null };
  }
}
