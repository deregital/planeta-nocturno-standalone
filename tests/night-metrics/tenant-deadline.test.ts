/**
 * El plazo por productora de los pedidos de Pluto: una lenta no demora a las
 * demás y, cuando se acaba el tiempo del pedido, las que faltan ni empiezan.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createTenantDeadline,
  TenantDeadlineError,
} from '@/server/pluto/tenant-deadline';
import { mapWithConcurrency } from '@/server/utils/map-with-concurrency';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createTenantDeadline', () => {
  it('devuelve lo que responde a tiempo y corta lo que no', async () => {
    const run = createTenantDeadline({ tenantMs: 100, responseMs: 10_000 });

    assert.equal(await run(async () => 'rápida'), 'rápida');
    await assert.rejects(
      run(() => wait(1_000).then(() => 'lenta')),
      (error) => error instanceof TenantDeadlineError && error.afterMs === 100,
    );
  });

  it('deja pasar los errores propios de la productora', async () => {
    const run = createTenantDeadline({ tenantMs: 100, responseMs: 10_000 });
    await assert.rejects(
      run(async () => {
        throw new Error('base caída');
      }),
      /base caída/,
    );
  });

  it('con el tiempo del pedido agotado, las que faltan no se consultan', async () => {
    const run = createTenantDeadline({ tenantMs: 200, responseMs: 300 });
    const started: number[] = [];
    const startedAt = Date.now();

    const results = await mapWithConcurrency(
      [0, 1, 2, 3, 4, 5],
      2,
      async (index) => {
        try {
          return await run(async () => {
            started.push(index);
            await wait(1_000);
            return 'ok';
          });
        } catch (error) {
          return error instanceof TenantDeadlineError ? 'caída' : 'error';
        }
      },
    );

    // Dos tandas de 200 ms recortadas a 300 ms en total; la tercera no empieza.
    assert.deepEqual(results, Array(6).fill('caída'));
    assert.deepEqual(started, [0, 1, 2, 3]);
    assert.ok(Date.now() - startedAt < 600, 'no esperó a las lentas');
  });
});
