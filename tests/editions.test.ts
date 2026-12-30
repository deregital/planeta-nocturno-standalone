// Editions: qué pantalla atiende cada URL según el tipo de plataforma.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import { NextRequest } from 'next/server';

import { EDITIONS, parseEdition } from '@/editions/registry';
import { routeByEdition } from '@/editions/route-request';
import { resolveEditionRoute } from '@/editions/routing';
import { type Edition, EDITION_IDS } from '@/editions/types';

const PRUEBA: Edition = {
  name: 'Prueba',
  screensFolder: 'expo',
  screens: ['/', '/organization/contacts', '/event/[slug]'],
  ownShell: false,
  organizerDatabase: true,
};

test('un valor vacío o desconocido se lee como `todo`', () => {
  for (const value of [undefined, null, '', '  ', 'otra', 'constructor']) {
    assert.equal(parseEdition(value), 'todo');
  }
  assert.equal(parseEdition(' Expo '), 'expo');
});

test('`todo` no reemplaza ninguna pantalla', () => {
  assert.equal(EDITIONS.todo.screensFolder, null);
  assert.deepEqual(EDITIONS.todo.screens, []);
  assert.equal(EDITIONS.todo.ownShell, false);
  assert.equal(EDITIONS.todo.organizerDatabase, true);
});

test('sólo cambian las pantallas declaradas', () => {
  const screen = (pathname: string) => ({ type: 'screen', pathname });

  assert.deepEqual(resolveEditionRoute(PRUEBA, '/'), screen('/ed/expo'));
  assert.deepEqual(
    resolveEditionRoute(PRUEBA, '/organization/contacts'),
    screen('/ed/expo/organization/contacts'),
  );
  assert.deepEqual(
    resolveEditionRoute(PRUEBA, '/event/feria%20de%20abril'),
    screen('/ed/expo/event/feria%20de%20abril'),
  );
  for (const pathname of [
    '/organization',
    '/organization/contacts/1',
    '/event',
    '/event/feria/checkout',
    '/api/trpc/events.getAll',
  ]) {
    assert.deepEqual(resolveEditionRoute(PRUEBA, pathname), {
      type: 'default',
    });
  }
});

test('la ruta interna no se puede abrir a mano en ninguna edition', () => {
  for (const edition of [...Object.values(EDITIONS), PRUEBA]) {
    for (const pathname of ['/ed', '/ed/expo', '/%65d/expo', '//ed/expo']) {
      assert.deepEqual(resolveEditionRoute(edition, pathname), {
        type: 'hidden',
      });
    }
  }
  assert.deepEqual(resolveEditionRoute(PRUEBA, '/editor'), { type: 'default' });
});

test('la respuesta conserva los headers y la búsqueda', () => {
  const headers = new Headers({ 'x-prueba': '1' });
  const respond = (path: string, edition: Edition) =>
    routeByEdition(
      new NextRequest(`https://prueba.pn.test${path}`),
      headers,
      edition,
    );

  const rewritten = respond('/organization/contacts?q=ana', PRUEBA);
  assert.equal(
    rewritten.headers.get('x-middleware-rewrite'),
    'https://prueba.pn.test/ed/expo/organization/contacts?q=ana',
  );
  assert.equal(rewritten.headers.get('x-middleware-request-x-prueba'), '1');

  const same = respond('/organization/contacts', EDITIONS.todo);
  assert.equal(same.headers.get('x-middleware-next'), '1');
  assert.equal(same.headers.get('x-middleware-rewrite'), null);
  assert.equal(same.headers.get('x-middleware-request-x-prueba'), '1');

  assert.equal(respond('/ed/expo', EDITIONS.todo).status, 404);
});

test('cada pantalla declarada existe y ninguna es una API', () => {
  for (const { screens, screensFolder } of Object.values(EDITIONS)) {
    for (const screen of screens) {
      assert.ok(!screen.startsWith('/api'), screen);
      const file = `ed/${screensFolder}${screen === '/' ? '' : screen}/page.tsx`;
      assert.ok(
        ['(backoffice)', '(client)'].some((group) =>
          existsSync(`src/app/${group}/${file}`),
        ),
        `falta ${file}`,
      );
    }
  }
});

test('la regla de ESLint conoce a todas las editions', async () => {
  const { EDITION_FOLDERS } =
    await import('../eslint/rules/edition-isolation.mjs');
  assert.deepEqual(EDITION_FOLDERS, [...EDITION_IDS]);
});
