// Enlaces del usuario: lectura del título y el ícono de la página, y los
// resguardos para que el servidor no pida direcciones internas.
//   npm run test:link-preview
import assert from 'node:assert/strict';
import { test } from 'node:test';

import sharp from 'sharp';

import {
  isSameSite,
  parseLinkPreviewHtml,
  sniffImageMime,
} from '@/lib/links/link-preview-html';
import {
  normalizeLinkUrl,
  userLinkDisplayName,
  userLinksInputSchema,
} from '@/lib/links/user-links';
import {
  iconDataUrl,
  isBlockedAddress,
  isFetchableUrl,
  MAX_ICON_BYTES,
} from '@/server/services/linkPreview';

test('lee el título y ordena los íconos: chico antes que el de Apple', () => {
  const html = `<!doctype html><html><head>
    <title>  Mi carpeta &amp; más
    </title>
    <link rel="apple-touch-icon" href="/apple.png" sizes="180x180">
    <link rel="icon" href="/icon-16.png" sizes="16x16">
    <link rel='shortcut icon' href='favicon-32.png' sizes='32x32'>
    <link rel="stylesheet" href="/style.css">
  </head><body><link rel="icon" href="/body.png"></body></html>`;
  const { title, icons } = parseLinkPreviewHtml(
    html,
    'https://example.com/carpeta/',
  );
  assert.equal(title, 'Mi carpeta & más');
  assert.deepEqual(
    icons.map((icon) => icon.href),
    [
      'https://example.com/carpeta/favicon-32.png',
      'https://example.com/icon-16.png',
      'https://example.com/apple.png',
    ],
  );
});

test('respeta <base>, prefiere SVG y descarta esquemas raros', () => {
  const { icons } = parseLinkPreviewHtml(
    `<head><base href="https://cdn.example.com/assets/">
      <link rel="icon" href="javascript:alert(1)">
      <link rel="icon" type="image/png" sizes="64x64" href="i64.png">
      <link rel="icon" type="image/svg+xml" href="logo.svg"></head>`,
    'https://example.com/',
  );
  assert.deepEqual(
    icons.map((icon) => icon.href),
    [
      'https://cdn.example.com/assets/logo.svg',
      'https://cdn.example.com/assets/i64.png',
    ],
  );
});

test('una página sin título ni íconos no rompe', () => {
  assert.deepEqual(parseLinkPreviewHtml('<p>hola</p>', 'https://a.com/'), {
    title: null,
    icons: [],
  });
});

test('reconoce imágenes por sus bytes, no por lo que dice el sitio', () => {
  assert.equal(
    sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])),
    'image/png',
  );
  assert.equal(
    sniffImageMime(new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01])),
    'image/x-icon',
  );
  assert.equal(
    sniffImageMime(
      new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="">'),
    ),
    'image/svg+xml',
  );
  assert.equal(
    sniffImageMime(new TextEncoder().encode('<!doctype html><html>')),
    null,
  );
});

test('un login de otro sitio no cuenta como la página (Drive privado)', () => {
  assert.equal(
    isSameSite(
      'https://drive.google.com/drive/folders/abc',
      'https://accounts.google.com/ServiceLogin',
    ),
    false,
  );
  assert.equal(
    isSameSite('https://example.com/a', 'https://www.example.com/b'),
    true,
  );
});

test('bloquea direcciones internas, también escritas como IPv6', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.5',
    '192.168.0.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    'no-es-ip',
  ]) {
    assert.equal(isBlockedAddress(address), true, address);
  }
  for (const address of ['8.8.8.8', '142.250.79.46', '2800:3f0:4002::200e']) {
    assert.equal(isBlockedAddress(address), false, address);
  }
});

test('sólo pide http(s) a puertos comunes y sin IPs privadas literales', () => {
  assert.equal(isFetchableUrl('https://drive.google.com/x'), true);
  assert.equal(isFetchableUrl('http://example.com:80/'), true);
  assert.equal(isFetchableUrl('http://127.0.0.1/'), false);
  assert.equal(isFetchableUrl('http://[::1]/'), false);
  assert.equal(isFetchableUrl('http://localhost/'), false);
  assert.equal(isFetchableUrl('http://db.internal/'), false);
  assert.equal(isFetchableUrl('https://example.com:5432/'), false);
  assert.equal(isFetchableUrl('https://user:pass@example.com/'), false);
  assert.equal(isFetchableUrl('file:///etc/passwd'), false);
  assert.equal(isFetchableUrl('ftp://example.com/'), false);
});

test('normaliza y valida los enlaces que carga el usuario', () => {
  assert.equal(
    normalizeLinkUrl('  drive.google.com/x '),
    'https://drive.google.com/x',
  );
  const parsed = userLinksInputSchema.parse([
    { url: 'linktr.ee/alguien', label: '  ' },
    { url: 'https://example.com', label: 'Mi web' },
  ]);
  assert.deepEqual(parsed, [
    { url: 'https://linktr.ee/alguien', label: null },
    { url: 'https://example.com', label: 'Mi web' },
  ]);
  assert.equal(
    userLinksInputSchema.safeParse([{ url: 'javascript:alert(1)' }]).success,
    false,
  );
  assert.equal(
    userLinksInputSchema.safeParse(
      Array.from({ length: 6 }, () => ({ url: 'https://a.com' })),
    ).success,
    false,
  );
});

test('el nombre visible: el del usuario, si no el título, si no el dominio', () => {
  const url = 'https://www.example.com/x';
  assert.equal(
    userLinkDisplayName({ url, label: 'Mío', title: 'Título' }),
    'Mío',
  );
  assert.equal(
    userLinkDisplayName({ url, label: null, title: 'Título' }),
    'Título',
  );
  assert.equal(
    userLinkDisplayName({ url, label: null, title: null }),
    'example.com',
  );
});

test('un favicon grande (JPG de más de 1000px) se achica en vez de descartarse', async () => {
  // Como el de exporealestateargentina.nuestrostickets.com: 1254px, 85 KB.
  const noise = Buffer.alloc(1254 * 1254 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
  const big = await sharp(noise, {
    raw: { width: 1254, height: 1254, channels: 3 },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  assert.ok(big.length > MAX_ICON_BYTES);

  const icon = await iconDataUrl(big);
  assert.ok(icon?.startsWith('data:image/png;base64,'));
  const png = Buffer.from((icon ?? '').split(',')[1], 'base64');
  assert.ok(png.length <= MAX_ICON_BYTES);
  const { width, height } = await sharp(png).metadata();
  assert.equal(width, 64);
  assert.equal(height, 64);
});

test('un ícono chico va tal cual; un .ico demasiado grande, no', async () => {
  const small = await sharp({
    create: { width: 16, height: 16, channels: 4, background: '#f00' },
  })
    .png()
    .toBuffer();
  assert.equal(
    await iconDataUrl(small),
    `data:image/png;base64,${small.toString('base64')}`,
  );

  const bigIco = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x01, 0x00]),
    Buffer.alloc(MAX_ICON_BYTES + 10),
  ]);
  assert.equal(await iconDataUrl(bigIco), null);
  assert.equal(await iconDataUrl(Buffer.from('<html></html>')), null);
});
