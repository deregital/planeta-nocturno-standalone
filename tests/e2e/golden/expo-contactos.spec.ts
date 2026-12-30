// Edition Expo: el expositor abre sus contactos desde el celular, con la barra
// de abajo. Prende la edition en la plataforma sembrada sólo mientras corre:
// el único usuario que agenda contactos ahí es orga3.
import { type Page } from '@playwright/test';
import { Client } from 'pg';

import {
  entrar,
  expect,
  sinDesbordes,
  test,
} from '@tests/e2e/support/fixtures';
import { newPerson, query, tenantUrl } from '@tests/e2e/support/stack';

async function setEdition(edition: string) {
  const control = new Client({
    connectionString: process.env.CONTROL_DATABASE_URL,
  });
  await control.connect();
  await control.query(`UPDATE tenants SET edition = $1 WHERE slug = 'prueba'`, [
    edition,
  ]);
  await control.end();
}

// La plataforma se guarda 30 segundos en memoria: se recarga hasta verla.
async function abrirContactos(page: Page) {
  await expect(async () => {
    await page.goto(`${tenantUrl()}/organization/contacts`);
    await expect(
      page.getByRole('heading', { name: 'Contactos', exact: true }),
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
}

test('Expo: contactos con barra inferior, nota, QR y permisos', async ({
  abrir,
}) => {
  const persona = newPerson('Visitante');
  const [contacto] = await query<{ id: string }>(
    `INSERT INTO "organizerContact" ("organizerId", source, "fullName", mail, "mailKey", "phoneNumber", "scannedAt", "clientScanId")
     SELECT id, 'card', $1, $2, $2, $3, now(), gen_random_uuid() FROM "user" WHERE name = 'orga3' RETURNING id`,
    [persona.fullName, persona.email, `+549${persona.phone}`],
  );
  await setEdition('expo');

  try {
    const page = await abrir('celular');
    await page.setViewportSize({ width: 360, height: 640 });
    await entrar(page, 'orga3');
    await abrirContactos(page);
    await sinDesbordes(page, 'los contactos de Expo');

    const barra = page.getByRole('navigation', { name: 'Principal' });
    for (const nombre of ['Contactos', 'Escanear', 'Invitar']) {
      await expect(barra.getByRole('link', { name: nombre })).toBeVisible();
    }

    await page.getByLabel('Buscar por nombre').fill(persona.fullName);
    await page.getByRole('button', { name: persona.fullName }).click();
    await page.getByRole('button', { name: 'Editar nota' }).click();
    await sinDesbordes(page, 'la nota del contacto');
    await page
      .getByRole('textbox', { name: `Nota de ${persona.fullName}` })
      .fill('Quiere el catálogo');
    await page.getByRole('button', { name: 'Guardar' }).click();
    // Al guardar vuelve al detalle, con la nota nueva.
    const detalle = page.getByRole('dialog', {
      name: persona.fullName,
      exact: true,
    });
    await expect(detalle.getByText('Quiere el catálogo')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(detalle).toBeHidden();
    const [guardado] = await query<{ note: string }>(
      'SELECT note FROM "organizerContact" WHERE id = $1',
      [contacto.id],
    );
    expect(guardado.note).toBe('Quiere el catálogo');

    await barra.getByRole('button', { name: 'Mi QR' }).click();
    await expect(page.getByAltText(/^QR con el contacto de/)).toBeVisible();
    await page.keyboard.press('Escape');

    await barra.getByRole('link', { name: 'Escanear' }).click();
    await expect(page).toHaveURL(/\/organization\/contacts\/scan$/);
    await expect(barra).toBeVisible();

    // Quien no agenda contactos no entra a la pantalla ni ve el armazón nuevo.
    const otra = await abrir('celular');
    await entrar(otra, 'orga1');
    await otra.goto(`${tenantUrl()}/organization/contacts`);
    await expect(otra).toHaveURL(/\/organization$/);
    await expect(otra.getByRole('button', { name: 'Mi QR' })).toHaveCount(0);
  } finally {
    await setEdition('todo');
    await query('DELETE FROM "organizerContact" WHERE id = $1', [contacto.id]);
  }
});
