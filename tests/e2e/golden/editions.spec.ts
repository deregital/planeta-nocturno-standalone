// Las pantallas propias de cada edition viven en `/ed/…`, una ruta interna: a
// mano no se abre, y las URLs públicas siguen atendiendo como siempre.
import { expect, test } from '@tests/e2e/support/fixtures';
import { tenantUrl } from '@tests/e2e/support/stack';

test('la ruta interna de las editions da 404', async ({ celular: page }) => {
  const oculta = await page.goto(`${tenantUrl()}/ed/expo`);
  expect(oculta?.status()).toBe(404);

  const inicio = await page.goto(tenantUrl());
  expect(inicio?.status()).toBe(200);
});
