// Edition Expo: el detalle del evento de quien expone. Primero su gente, con la
// ficha de cada uno; y según el evento, links, invitaciones y equipo.
import {
  entrar,
  expect,
  sinDesbordes,
  test,
} from '@tests/e2e/support/fixtures';
import { query, seedEvent, tenantUrl } from '@tests/e2e/support/stack';

test('Expo: el expositor encuentra a un invitado y ve sus datos', async ({
  abrir,
}) => {
  const evento = seedEvent('fiesta-paga');
  const [invitado] = await query<{ fullName: string; mail: string }>(
    `SELECT t."fullName", t.mail FROM "emittedTicket" t
       JOIN "ticketGroup" g ON g.id = t."ticketGroupId"
       JOIN "user" u ON u.id = g."invitedById"
      WHERE t."eventId" = $1 AND u.name = 'orga1' AND g.status <> 'BOOKED'
      ORDER BY t."createdAt" LIMIT 1`,
    [evento.id],
  );
  expect(invitado, 'orga1 no tiene invitados en el evento').toBeTruthy();

  const page = await abrir('celular');
  await page.setViewportSize({ width: 360, height: 640 });
  await entrar(page, 'orga1');
  await page.goto(`${tenantUrl()}/organization?evento=${evento.slug}`);
  await page.getByRole('link', { name: /Detalle del evento/ }).click();
  await expect(page.getByRole('heading', { name: evento.name })).toBeVisible();
  const lista = page.getByRole('list', { name: 'Invitados' });
  await expect(lista).toBeVisible();
  await sinDesbordes(page, 'el detalle del evento');

  await page.getByLabel('Buscar invitado').fill(invitado.fullName);
  await lista.getByRole('button', { name: invitado.fullName }).first().click();
  const ficha = page.getByRole('dialog', { name: invitado.fullName });
  await expect(ficha.getByText(invitado.mail)).toBeVisible();
  await expect(
    ficha.getByRole('button', { name: 'Reenviarle el ticket' }),
  ).toBeVisible();
  await sinDesbordes(page, 'la ficha del invitado');
  await page.keyboard.press('Escape');
  await expect(ficha).toBeHidden();

  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  expect((await descarga).suggestedFilename()).toBe(
    `Invitados - ${evento.name}.xlsx`,
  );

  // Un link por tipo de ticket, siempre a su nombre.
  await page.getByRole('button', { name: 'Links', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /^Copiar el link de/ }).first(),
  ).toBeVisible();
  await sinDesbordes(page, 'los links por tipo');

  await page.getByRole('main').getByRole('link', { name: 'Invitar' }).click();
  await expect(page).toHaveURL(/\/organization\?evento=/);

  // Un evento que no es suyo vuelve a Invitar.
  await page.goto(`${tenantUrl()}/organization/event/no-es-suyo`);
  await expect(page).toHaveURL(/\/organization$/);
});

test('Expo: comparte varias invitaciones juntas', async ({ abrir }) => {
  const evento = seedEvent('egresados');
  const page = await abrir('celular');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    const w = window as unknown as { __compartido?: string };
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        w.__compartido = data.text;
      },
    });
  });
  await entrar(page, 'orga1');
  await page.goto(`${tenantUrl()}/organization/event/${evento.slug}`);
  await page.getByRole('button', { name: 'Invitaciones' }).click();
  await sinDesbordes(page, 'las invitaciones');
  await page.getByRole('button', { name: 'Compartir varias juntas' }).click();
  await page.getByRole('checkbox').nth(0).click();
  await page.getByRole('checkbox').nth(1).click();
  await sinDesbordes(page, 'elegir invitaciones');
  await page.getByRole('button', { name: 'Compartir 2' }).click();
  const cajon = page.getByRole('dialog');
  await cajon.getByLabel('Para quién son').fill('Stand 12');
  await cajon.getByRole('button', { name: 'Compartir 2 enlaces' }).click();
  await expect(cajon).toBeHidden();
  const texto = await page.evaluate(
    () => (window as unknown as { __compartido?: string }).__compartido,
  );
  const codigos = [...texto!.matchAll(/invite=([A-Z0-9]{6})/g)].map(
    (match) => match[1],
  );
  expect(codigos).toHaveLength(2);

  try {
    await expect
      .poll(() =>
        query(
          'SELECT shared, "sharedWith" FROM "ticketXOrganizer" WHERE code = ANY($1)',
          [codigos],
        ),
      )
      .toEqual([
        { shared: true, sharedWith: 'Stand 12' },
        { shared: true, sharedWith: 'Stand 12' },
      ]);
    // Cambiar de sección no pierde lo recién compartido.
    await page.getByRole('button', { name: 'Invitados', exact: true }).click();
    await page.getByRole('button', { name: 'Invitaciones' }).click();
    await page.getByRole('button', { name: /^Compartidas/ }).click();
    await expect(page.getByText('para Stand 12')).toHaveCount(2);
  } finally {
    await query(
      'UPDATE "ticketXOrganizer" SET shared = false, "sharedWith" = NULL WHERE code = ANY($1)',
      [codigos],
    );
  }
});

test('Expo: el jefe ve a su equipo y reparte invitaciones', async ({
  abrir,
}) => {
  const evento = seedEvent('egresados');
  const [orga] = await query<{ fullName: string }>(
    `SELECT "fullName" FROM "user" WHERE name = 'orga1'`,
  );
  const page = await abrir('celular');
  await page.setViewportSize({ width: 360, height: 640 });
  await entrar(page, 'jefe');
  await page.goto(`${tenantUrl()}/organization/event/${evento.slug}`);
  await page.getByRole('button', { name: 'Equipo', exact: true }).click();
  const equipo = page.getByRole('list', { name: 'Equipo' });
  await expect(equipo.getByText(/Sin compartir: \d+/).first()).toBeVisible();
  await sinDesbordes(page, 'el equipo');

  await page.getByRole('button', { name: 'Repartir invitaciones' }).click();
  const reparto = page.getByRole('dialog');
  await expect(reparto.getByText(orga.fullName).first()).toBeVisible();
  await sinDesbordes(page, 'el reparto');
  await page.keyboard.press('Escape');
  await expect(reparto).toBeHidden();

  // Tocar a alguien muestra sólo su gente.
  await equipo.getByRole('button', { name: orga.fullName }).click();
  await expect(page.getByRole('combobox', { name: 'De quién' })).toHaveText(
    orga.fullName,
  );
});
