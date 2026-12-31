import { test } from '@playwright/test';

import { setEdition } from '@tests/e2e/support/edition';

test('volver la plataforma a Todo', () => setEdition('todo'));
