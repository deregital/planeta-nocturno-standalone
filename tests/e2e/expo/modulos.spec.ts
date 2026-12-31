// Edition Expo: lo apagado no está en el menú, ni por URL, ni en la API, y los
// roles guardan sus permisos para cuando la plataforma cambie de edition.
import { type Page } from '@playwright/test';

import {
  entrar,
  expect,
  sinDesbordes,
  test,
} from '@tests/e2e/support/fixtures';
import { query, seedEvent, tenantUrl } from '@tests/e2e/support/stack';

const TICKETING_ROLE = '00000000-0000-4000-a000-000000000002';

/** Estado HTTP de una consulta a la API con la sesión de la página. */
function api(page: Page, procedure: string, body?: unknown) {
  return page.evaluate(
    async ([name, json]) => {
      const response = await fetch(
        `/api/trpc/${name}`,
        json === undefined
          ? undefined
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ json }),
            },
      );
      return response.status;
    },
    [procedure, body] as const,
  );
}

test('Expo: quien organiza no ve mesa de trabajo, sorteos ni carpetas', async ({
  abrir,
}) => {
  const page = await abrir('escritorio');
  await entrar(page, 'admin');
  await page.goto(`${tenantUrl()}/admin/event`);
  const menu = page.getByRole('complementary');
  await expect(menu.getByRole('link', { name: 'Base de Datos' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Mesa de Trabajo' })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: /carpeta/i })).toHaveCount(0);

  for (const nombre of ['Expositores', 'Acreditar', 'Perfil']) {
    await expect(menu.getByRole('link', { name: nombre })).toBeVisible();
  }

  expect(await api(page, 'marketing.board')).toBe(403);
  expect(
    await api(page, 'eventFolder.create', { name: 'Prueba', color: '#000000' }),
  ).toBe(403);

  await page.goto(`${tenantUrl()}/admin/workboard`);
  await expect(page).toHaveURL(/\/admin\/event$/);

  await page.goto(
    `${tenantUrl()}/admin/event/${seedEvent('fiesta-paga').slug}`,
  );
  await expect(
    page.getByRole('button', { name: 'Emitir ticket' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /sorteo/i })).toHaveCount(0);

  await page.goto(`${tenantUrl()}/admin/users`);
  await expect(
    page.getByRole('heading', { name: 'Expositores', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Nuevo expositor' }),
  ).toBeVisible();

  // Un evento nuevo arranca con "agendar contactos".
  await page.goto(`${tenantUrl()}/admin/event/create`);
  const agendar = page.locator('#allowContactScan');
  // El primer clic puede llegar antes de que la página responda.
  await expect(async () => {
    if (!(await agendar.isVisible())) {
      await page
        .getByRole('button', { name: 'Configuración adicional del evento' })
        .click();
    }
    await expect(agendar).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await expect(agendar).toBeChecked();

  // Boletería tiene "Sorteos" en su rol y quien organiza ya no: igual la edita.
  const [boleteria] = await query<{ id: string; fullName: string }>(
    `SELECT id, "fullName" FROM "user" WHERE name = 'boleteria'`,
  );
  expect(await api(page, 'user.partialUpdate', boleteria)).toBe(200);
});

test('Expo: la API no le da base de datos al expositor', async ({ abrir }) => {
  const page = await abrir('celular');
  await entrar(page, 'orga1');
  const [orga] = await query<{ id: string }>(
    `SELECT id FROM "user" WHERE name = 'orga1'`,
  );
  const input = encodeURIComponent(JSON.stringify({ json: orga.id }));
  expect(
    await api(
      page,
      `emittedTickets.getAllUniqueBuyerByOrganizer?input=${input}`,
    ),
  ).toBe(403);
});

test('Expo: guardar un rol conserva los permisos de lo apagado', async ({
  abrir,
}) => {
  const permisos = async () =>
    (
      await query<{ permission: string }>(
        'SELECT permission FROM "accessRolePermission" WHERE "roleId" = $1 ORDER BY permission',
        [TICKETING_ROLE],
      )
    ).map((row) => row.permission);
  const antes = await permisos();
  expect(antes).toEqual(
    expect.arrayContaining(['tickets:raffle', 'events:folders_read']),
  );

  const page = await abrir('escritorio');
  await entrar(
    page,
    process.env.TENANT_SYSTEM_ADMIN_USERNAME!,
    'prueba',
    process.env.TENANT_SYSTEM_ADMIN_PASSWORD!,
  );
  await page.goto(`${tenantUrl()}/admin/roles/${TICKETING_ROLE}`);
  await expect(page.getByText('Emitir entradas')).toBeVisible();
  await expect(page.getByText('Realizar sorteos')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Mesa de Trabajo' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page).toHaveURL(/\/admin\/roles$/);
  expect(await permisos()).toEqual(antes);
});

test('Expo: el jefe encuentra a su equipo en Perfil', async ({ abrir }) => {
  const page = await abrir('celular');
  await page.setViewportSize({ width: 360, height: 640 });
  await entrar(page, 'jefe');
  await page.goto(`${tenantUrl()}/profile`);
  await page.getByRole('link', { name: 'Mi equipo' }).click();
  await expect(
    page.getByRole('heading', { name: 'Mi equipo', exact: true }),
  ).toBeVisible();
  await sinDesbordes(page, 'Mi equipo');
});
