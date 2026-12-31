// Editions: qué pantalla atiende cada URL según el tipo de plataforma.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import { NextRequest } from 'next/server';

import { EDITIONS, parseEdition } from '@/editions/registry';
import { routeByEdition } from '@/editions/route-request';
import { resolveEditionRoute } from '@/editions/routing';
import { type Edition, EDITION_IDS } from '@/editions/types';
import { DEFAULT_WORDS } from '@/editions/words';
import {
  getEffectivePermissions,
  mergeRolePermissions,
} from '@/lib/rbac/modules';
import { getVisibleRoutes } from '@/lib/rbac/navigation';
import {
  ALL_ACCESS_PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
  TENANT_PERMISSIONS,
} from '@/lib/rbac/permissions';

const PRUEBA: Edition = {
  name: 'Prueba',
  screensFolder: 'expo',
  screens: ['/', '/organization/contacts', '/event/[slug]'],
  ownShell: false,
  modulesOff: [],
  organizerDatabase: true,
  words: DEFAULT_WORDS,
  newEvent: {},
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
  assert.deepEqual(EDITIONS.todo.modulesOff, []);
  assert.equal(EDITIONS.todo.words, DEFAULT_WORDS);
  assert.deepEqual(EDITIONS.todo.newEvent, {});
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

test('`todo` no le saca permisos a ningún rol', () => {
  for (const permissions of [
    TENANT_PERMISSIONS,
    ...Object.values(SYSTEM_ROLE_PERMISSIONS),
  ]) {
    assert.deepEqual(
      getEffectivePermissions(permissions, EDITIONS.todo),
      permissions,
    );
  }
});

test('Expo apaga mesa de trabajo, sorteos y carpetas, y nada más', () => {
  const expo = getEffectivePermissions(ALL_ACCESS_PERMISSIONS, EDITIONS.expo);
  assert.deepEqual(
    ALL_ACCESS_PERMISSIONS.filter((permission) => !expo.includes(permission)),
    [
      'events:folders_read',
      'events:folders_read_all',
      'events:folders',
      'tickets:raffle',
      'marketing:read',
      'marketing:update',
      'marketing:configure',
    ],
  );
});

test('en Expo el expositor no tiene base de datos; quien ve toda, sí', () => {
  const { ORGANIZER } = SYSTEM_ROLE_PERMISSIONS;
  assert.ok(ORGANIZER.includes('database:read'));
  assert.deepEqual(
    getEffectivePermissions(ORGANIZER, EDITIONS.expo),
    ORGANIZER.filter((permission) => permission !== 'database:read'),
  );
  assert.ok(
    getEffectivePermissions(
      [...ORGANIZER, 'database:read_all'],
      EDITIONS.expo,
    ).includes('database:read'),
  );
});

test('guardar un rol en Expo conserva lo que no se ve', () => {
  const current = [
    'events:read',
    'events:folders_read',
    'tickets:read',
    'tickets:raffle',
  ] as const;

  // Sin tocar nada, y sumando un permiso.
  assert.deepEqual(
    mergeRolePermissions(
      ['events:read', 'tickets:read', 'tickets:resend'],
      current,
      EDITIONS.expo,
    ),
    [
      'events:read',
      'events:folders_read',
      'tickets:read',
      'tickets:resend',
      'tickets:raffle',
    ],
  );
  // Sacar "Ver eventos" se lleva las carpetas: no puede volver por ellas.
  assert.deepEqual(
    mergeRolePermissions(['tickets:read'], current, EDITIONS.expo),
    ['tickets:read', 'tickets:raffle'],
  );
  // Lo apagado no se puede sumar.
  assert.deepEqual(
    mergeRolePermissions(['marketing:read'], current, EDITIONS.expo),
    [],
  );
  // En `todo` se guarda lo elegido, sin arrastrar nada.
  assert.deepEqual(
    mergeRolePermissions(['tickets:read'], current, EDITIONS.todo),
    ['tickets:read'],
  );
});

test('el menú usa las palabras y los módulos de la edition', () => {
  const menu = (
    role: keyof typeof SYSTEM_ROLE_PERMISSIONS,
    id: 'todo' | 'expo',
  ) =>
    getVisibleRoutes(
      getEffectivePermissions(SYSTEM_ROLE_PERMISSIONS[role], EDITIONS[id]),
      {},
      EDITIONS[id].words,
    ).map((route) => route.title);

  assert.deepEqual(menu('ADMIN', 'todo'), [
    'Eventos',
    'Estadísticas',
    'Base de Datos',
    'Mesa de Trabajo',
    'Organizadores',
    'Escanear',
    'Mis Datos',
    'Configuración',
  ]);
  assert.deepEqual(menu('ADMIN', 'expo'), [
    'Eventos',
    'Estadísticas',
    'Base de Datos',
    'Expositores',
    'Acreditar',
    'Perfil',
    'Configuración',
  ]);
  assert.deepEqual(menu('TICKETING', 'expo'), ['Eventos', 'Acreditar']);
  assert.deepEqual(menu('CONTROL_TICKETING', 'expo'), ['Acreditar']);
  assert.ok(menu('CHIEF_ORGANIZER', 'todo').includes('Organizadores'));
  assert.ok(menu('CHIEF_ORGANIZER', 'expo').includes('Mi equipo'));
});
