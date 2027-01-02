// Marketing: mandar gente de la base de clientes a la Mesa de Trabajo y seguir
// el contacto desde el celular (pasar de etapa, volver y dejar una nota).
import type { Locator, Page } from '@playwright/test';

import {
  entrar,
  expect,
  sinDesbordes,
  test,
} from '@tests/e2e/support/fixtures';
import { query, seedEvent, tenantUrl } from '@tests/e2e/support/stack';

/** Aprieta la tarjeta, espera las etapas y la suelta en una. */
async function arrastrarConElDedo(page: Page, card: Locator, stage: string) {
  await card.scrollIntoViewIfNeeded();
  const cdp = await page.context().newCDPSession(page);
  const centro = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const touch = (type: 'touchStart' | 'touchMove', at: object) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [at] } as never);
  const from = await centro(card);
  await touch('touchStart', from);
  const target = page
    .getByRole('group', { name: 'Soltar en una etapa' })
    .getByText(stage, { exact: true });
  await expect(target).toBeVisible();
  const to = await centro(target);
  for (let step = 1; step <= 8; step += 1) {
    await touch('touchMove', {
      x: from.x + ((to.x - from.x) * step) / 8,
      y: from.y + ((to.y - from.y) * step) / 8,
    });
    await page.waitForTimeout(30);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await cdp.detach();
}

test('de la base de clientes a la mesa de trabajo, y seguimiento desde el celular', async ({
  escritorio,
  celular,
}) => {
  const event = seedEvent('en-curso');
  const [persona] = await query<{ dni: string; fullName: string }>(
    `SELECT dni, "fullName" FROM "emittedTicket" WHERE "eventId" = $1
     ORDER BY "createdAt" DESC, dni LIMIT 1`,
    [event.id],
  );
  // El stack se reusa entre corridas: que siempre arranque afuera del tablero.
  await query('DELETE FROM "marketingWhatsappMessage"');
  await query('DELETE FROM "marketingContact" WHERE dni = $1', [persona.dni]);

  await entrar(escritorio, 'admin');
  await escritorio.goto(`${tenantUrl()}/admin/database`);
  const casilla = escritorio.getByRole('checkbox', {
    name: `Elegir a ${persona.fullName}`,
    exact: true,
  });
  await expect(async () => {
    await escritorio.getByRole('textbox').first().fill('');
    await escritorio.getByRole('textbox').first().fill(persona.dni);
    await expect(casilla).toHaveCount(1, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await casilla.click();
  await escritorio
    .getByRole('button', { name: 'Enviar a Mesa de Trabajo' })
    .click();
  const enviar = escritorio.getByRole('dialog');
  await enviar.getByLabel('Nota (opcional)').fill('Sale del evento en curso');
  await enviar.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(
    escritorio.getByText('1 contacto entró en Por contactar'),
  ).toBeVisible();

  await entrar(celular, 'admin');
  await celular.goto(`${tenantUrl()}/admin/workboard`);
  const tarjeta = celular
    .getByRole('article')
    .filter({ hasText: persona.fullName });
  await expect(async () => {
    await celular.getByRole('textbox', { name: 'Buscar contactos' }).fill('');
    await celular
      .getByRole('textbox', { name: 'Buscar contactos' })
      .fill(persona.dni);
    await expect(tarjeta).toHaveCount(1, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(tarjeta).toContainText('Sale del evento en curso');
  // Quien lo mandó queda a cargo, y el tablero arranca en los propios.
  await expect(celular.getByLabel('Filtrar por responsable')).toContainText(
    'Mis contactos',
  );
  await sinDesbordes(celular, 'la mesa de trabajo');

  // El mensaje propio ya aparece escrito al abrir WhatsApp.
  await celular.getByRole('button', { name: 'Mi mensaje de WhatsApp' }).click();
  const mensaje = celular.getByRole('dialog');
  await mensaje.getByLabel('Mensaje de WhatsApp').fill('Te esperamos, ');
  await mensaje.getByRole('button', { name: 'Insertar nombre' }).click();
  await expect(mensaje.getByText('Te esperamos, María')).toBeVisible();
  await sinDesbordes(celular, 'el mensaje de WhatsApp');
  await mensaje.getByRole('button', { name: 'Guardar' }).click();
  await expect(mensaje).toBeHidden();
  const conMensaje = /wa\.me\/\d+\?text=Te%20esperamos%2C%20[^{%]/;
  const whatsapp = tarjeta.getByRole('link', { name: /por WhatsApp$/ });
  await expect(whatsapp).toHaveAttribute('href', conMensaje);
  await celular.reload();
  await expect(whatsapp.first()).toHaveAttribute('href', conMensaje);
  await celular
    .getByRole('textbox', { name: 'Buscar contactos' })
    .fill(persona.dni);
  await expect(tarjeta).toHaveCount(1);

  // Se arrastra a otra etapa: sale de ésta y aparece en la otra. Y se puede volver.
  await arrastrarConElDedo(celular, tarjeta, 'Contactado');
  await expect(tarjeta).toBeHidden();
  await celular.getByRole('button', { name: /^Contactado/ }).click();
  await expect(tarjeta).toBeVisible();
  await arrastrarConElDedo(celular, tarjeta, 'Por contactar');
  await expect(tarjeta).toBeHidden();
  await celular.getByRole('button', { name: /^Por contactar/ }).click();

  await tarjeta
    .getByRole('button', { name: persona.fullName, exact: true })
    .click();
  const detalle = celular.getByRole('dialog');
  await expect(detalle.getByText(event.name)).toBeVisible();
  await expect(detalle.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    conMensaje,
  );
  await detalle.getByLabel('Nota nueva').fill('Respondió que viene');
  await detalle.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(
    detalle.getByRole('listitem').filter({ hasText: 'Respondió que viene' }),
  ).toBeVisible();

  const historial = await query<{ kind: string }>(
    `SELECT a.kind FROM "marketingActivity" a
     JOIN "marketingContact" c ON c.id = a."contactId"
     WHERE c.dni = $1 ORDER BY a."createdAt"`,
    [persona.dni],
  );
  expect(historial.map((item) => item.kind)).toEqual([
    'added',
    'assigned',
    'note',
    // Fue y volvió enseguida: no queda en el historial.
    'note',
  ]);

  // Se archiva arrastrando, se encuentra en los archivados y se devuelve.
  await celular.keyboard.press('Escape');
  await expect(detalle).toBeHidden();
  await arrastrarConElDedo(celular, tarjeta, 'Archivar');
  await expect(tarjeta).toBeHidden();
  await expect(
    celular.getByText(`Archivaste a ${persona.fullName}`),
  ).toBeVisible();
  await celular.getByRole('link', { name: 'Archivados' }).click();
  await expect(
    celular.getByRole('heading', { name: 'Archivados' }),
  ).toBeVisible();
  await celular.getByLabel('Buscar contactos').fill(persona.dni);
  const archivados = celular
    .getByRole('list', { name: 'Contactos archivados' })
    .getByRole('listitem');
  await expect(archivados).toHaveCount(1);
  await expect(archivados).toContainText('Respondió que viene');
  await sinDesbordes(celular, 'los archivados');
  await archivados
    .getByRole('button', { name: `Devolver a ${persona.fullName} al tablero` })
    .click();
  await expect(archivados).toHaveCount(0);
  await celular.getByRole('button', { name: 'Volver al tablero' }).click();
  await celular.getByLabel('Buscar contactos').fill(persona.dni);
  await expect(tarjeta).toHaveCount(1);
});
