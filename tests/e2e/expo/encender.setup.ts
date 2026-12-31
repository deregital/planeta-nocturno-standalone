import { test } from '@playwright/test';

import { setEdition } from '@tests/e2e/support/edition';

// Corre después del golden path, que usa la misma plataforma con todo prendido.
test('pasar la plataforma a Expo', async () => {
  await setEdition('expo');
  // La plataforma se guarda 30 segundos en memoria, en más de un lugar.
  await new Promise((resolve) => setTimeout(resolve, 32_000));
});
