// Edition Expo: el expositor abre sus contactos desde el celular, con la barra
// de abajo, escanea, invita y muestra su QR. Prende la edition en la
// plataforma sembrada sólo mientras corre este archivo:
// el único usuario que agenda contactos ahí es orga3.
import { type Page } from '@playwright/test';
import { Client } from 'pg';
import QRCode from 'qrcode';

import {
  camara,
  entrar,
  expect,
  sinDesbordes,
  test,
} from '@tests/e2e/support/fixtures';
import {
  newPerson,
  query,
  seedEvent,
  tenantUrl,
} from '@tests/e2e/support/stack';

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

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => setEdition('expo'));
test.afterAll(() => setEdition('todo'));

test('Expo: contactos con barra inferior, nota, QR y permisos', async ({
  abrir,
}) => {
  const persona = newPerson('Visitante');
  const [contacto] = await query<{ id: string }>(
    `INSERT INTO "organizerContact" ("organizerId", source, "fullName", mail, "mailKey", "phoneNumber", "scannedAt", "clientScanId")
     SELECT id, 'card', $1, $2, $2, $3, now(), gen_random_uuid() FROM "user" WHERE name = 'orga3' RETURNING id`,
    [persona.fullName, persona.email, `+549${persona.phone}`],
  );

  try {
    const page = await abrir('celular');
    await page.setViewportSize({ width: 360, height: 640 });
    await entrar(page, 'orga3');
    await abrirContactos(page);
    await sinDesbordes(page, 'los contactos de Expo');

    const barra = page.getByRole('navigation', { name: 'Principal' });
    for (const nombre of ['Contactos', 'Escanear', 'Invitar', 'Perfil']) {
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

    // En el stand muchas veces no hay señal: el QR abre igual y se puede volver.
    await page.waitForTimeout(2_500);
    await page.context().setOffline(true);
    await barra.getByRole('button', { name: 'Mi QR' }).click();
    await expect(page.getByAltText(/^QR con el contacto de/)).toBeVisible();
    await sinDesbordes(page, 'mi QR');
    await barra.getByRole('link', { name: 'Contactos' }).click();
    await expect(page.getByLabel('Buscar por nombre')).toBeVisible();
    await page.context().setOffline(false);

    // Perfil: sus datos, sin Base de datos ni otro menú, y se sale desde ahí.
    await barra.getByRole('link', { name: 'Perfil' }).click();
    await expect(
      page.getByRole('heading', { name: 'Perfil', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Base de Datos' })).toHaveCount(
      0,
    );
    await expect(page.getByRole('button', { name: 'Tu cuenta' })).toHaveCount(
      0,
    );
    await sinDesbordes(page, 'Perfil');
    await barra.getByRole('button', { name: 'Mi QR' }).click();
    await page.getByRole('link', { name: 'Editar mis datos' }).click();
    await expect(page.getByLabel('DNI/Pasaporte')).toBeVisible();
    await sinDesbordes(page, 'editar mis datos');
    await page.getByRole('button', { name: 'Guardar' }).click();
    await expect(
      page.getByText('Perfil actualizado correctamente'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Perfil', exact: true }),
    ).toBeVisible();
    for (const ruta of ['/admin/database', '/admin/database/12345678']) {
      await page.goto(`${tenantUrl()}${ruta}`);
      await expect(page).toHaveURL(/\/organization$/);
    }
    await barra.getByRole('link', { name: 'Perfil' }).click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login/);

    // Quien no agenda contactos no entra a la pantalla ni ve el armazón nuevo.
    const otra = await abrir('celular');
    await entrar(otra, 'orga1');
    await otra.goto(`${tenantUrl()}/organization/contacts`);
    await expect(otra).toHaveURL(/\/organization$/);
    await expect(otra.getByRole('button', { name: 'Mi QR' })).toHaveCount(0);
    await expect(
      otra.getByRole('main').getByText('Próximos Eventos'),
    ).toBeVisible();
    // Tampoco Base de datos: también es expositor.
    await otra.goto(`${tenantUrl()}/admin/database`);
    await expect(otra).toHaveURL(/\/organization$/);
  } finally {
    await query('DELETE FROM "organizerContact" WHERE id = $1', [contacto.id]);
  }
});

test('Expo: escanea a alguien, le deja una nota y sigue con otro', async ({
  abrir,
}, testInfo) => {
  const personas = [newPerson('Escaneada'), newPerson('Segunda')];
  const qrs = await Promise.all(
    personas.map(async (persona, index) => {
      const file = testInfo.outputPath(`contacto-${index}.png`);
      await QRCode.toFile(
        file,
        `BEGIN:VCARD\r\nVERSION:3.0\r\nN:;${persona.fullName};;;\r\nFN:${persona.fullName}\r\nEMAIL:${persona.email}\r\nEND:VCARD\r\n`,
        { width: 600, margin: 4 },
      );
      return file;
    }),
  );

  try {
    const page = await abrir('celular');
    await page.setViewportSize({ width: 360, height: 640 });
    await entrar(page, 'orga3');
    await abrirContactos(page);
    const barra = page.getByRole('navigation', { name: 'Principal' });
    await barra.getByRole('link', { name: 'Escanear' }).click();
    await expect(page.locator('video').first()).toBeVisible();
    await sinDesbordes(page, 'Escanear');

    await camara(page, qrs[0]);
    await expect(
      page.getByRole('heading', { name: personas[0].fullName }),
    ).toBeVisible({ timeout: 20_000 });
    await camara(page, null);
    await sinDesbordes(page, 'la persona escaneada');
    await page.getByLabel('Nota').fill('Llamar el lunes');

    // Mostrar el QR en el medio no pierde lo que se estaba escribiendo.
    await barra.getByRole('button', { name: 'Mi QR' }).click();
    await expect(page.getByAltText(/^QR con el contacto de/)).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);
    await barra.getByRole('link', { name: 'Escanear' }).click();
    await expect(page.getByLabel('Nota')).toHaveValue('Llamar el lunes');

    await page.getByRole('button', { name: 'Guardar y escanear otro' }).click();
    await expect(page.getByText('Recién escaneados')).toBeVisible();
    await camara(page, qrs[1]);
    await expect(
      page.getByRole('heading', { name: personas[1].fullName }),
    ).toBeVisible({ timeout: 20_000 });
    // Con la nota escrita se va a otra pantalla: se guarda sola.
    await page.getByLabel('Nota').fill('Pidió precios');
    await barra.getByRole('link', { name: 'Contactos' }).click();
    await expect(page).toHaveURL(/\/organization\/contacts$/);

    await expect
      .poll(() =>
        query(
          'SELECT "fullName", note FROM "organizerContact" WHERE mail = ANY($1) ORDER BY "scannedAt"',
          [personas.map((persona) => persona.email)],
        ),
      )
      .toEqual([
        { fullName: personas[0].fullName, note: 'Llamar el lunes' },
        { fullName: personas[1].fullName, note: 'Pidió precios' },
      ]);
  } finally {
    await query('DELETE FROM "organizerContact" WHERE mail = ANY($1)', [
      personas.map((persona) => persona.email),
    ]);
  }
});

test('Expo: invita con su link y con una invitación de una persona', async ({
  abrir,
}) => {
  const conLink = seedEvent('fiesta-paga');
  const conCodigos = seedEvent('egresados');
  const [orga] = await query<{ id: string; code: string }>(
    `SELECT id, code FROM "user" WHERE name = 'orga3'`,
  );
  const page = await abrir('celular');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    const w = window as unknown as { __compartido?: string };
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        w.__compartido = data.url;
      },
    });
  });
  await entrar(page, 'orga3');
  await abrirContactos(page);

  await page.goto(`${tenantUrl()}/organization?evento=${conLink.slug}`);
  await expect(page.getByAltText(/^QR para sacar el ticket de/)).toBeVisible();
  await sinDesbordes(page, 'Invitar con link');
  const whatsapp = await page
    .getByRole('link', { name: 'Compartir por WhatsApp' })
    .getAttribute('href');
  const mensaje = new URL(whatsapp!).searchParams.get('text')!;
  expect(mensaje).toContain(
    `${tenantUrl()}/event/${conLink.slug}?organizer=${orga.code}`,
  );
  // El mismo link que da el detalle del evento.
  await page.getByRole('link', { name: /Detalle del evento/ }).click();
  await page.getByRole('button', { name: 'Ver código QR del evento' }).click();
  await expect(
    page.getByRole('dialog').getByText(mensaje.slice(mensaje.indexOf('http'))),
  ).toBeVisible();

  // Los que vinieron salen de la misma cuenta que "Mis invitados".
  await page.goto(`${tenantUrl()}/organization?evento=${conCodigos.slug}`);
  await expect(
    page.getByRole('main').getByText('Se registraron'),
  ).toBeVisible();
  await sinDesbordes(page, 'Invitar con códigos');
  await page.getByRole('button', { name: 'Compartir una invitación' }).click();
  const cajon = page.getByRole('dialog');
  await cajon.getByRole('textbox', { name: 'Para quién es' }).fill('Ana Expo');
  await sinDesbordes(page, 'compartir una invitación');
  await cajon.getByRole('button', { name: 'Compartir' }).click();
  await expect(cajon).toBeHidden();
  const link = await page.evaluate(
    () => (window as unknown as { __compartido?: string }).__compartido,
  );
  const code = link!.split('invite=')[1];
  await expect
    .poll(() =>
      query(
        'SELECT shared, "sharedWith", "organizerId" FROM "ticketXOrganizer" WHERE code = $1',
        [code],
      ),
    )
    .toEqual([{ shared: true, sharedWith: 'Ana Expo', organizerId: orga.id }]);
  await query(
    'UPDATE "ticketXOrganizer" SET shared = false, "sharedWith" = NULL WHERE code = $1',
    [code],
  );
});
