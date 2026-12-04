// Reintento de una transacción que Postgres cortó por deadlock o serialización
// (RCA del checkout de invitación del 24/11).
//   npm run test:transaction-retry
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isRetryableTransactionError,
  retryTransactionOnce,
} from '@/server/utils/transaction-retry';

const pgError = (code: string) => Object.assign(new Error(code), { code });

test('reconoce deadlock y serialización, también envueltos por Drizzle', () => {
  assert.equal(isRetryableTransactionError(pgError('40P01')), true);
  assert.equal(isRetryableTransactionError(pgError('40001')), true);
  assert.equal(
    isRetryableTransactionError(
      new Error('Failed query', { cause: pgError('40P01') }),
    ),
    true,
  );
  assert.equal(isRetryableTransactionError(pgError('23505')), false);
  assert.equal(isRetryableTransactionError(new Error('otra cosa')), false);
  assert.equal(isRetryableTransactionError(null), false);
});

test('repite una sola vez ante un deadlock', async () => {
  let calls = 0;
  const result = await retryTransactionOnce(async () => {
    calls++;
    if (calls === 1) throw pgError('40P01');
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(
    retryTransactionOnce(async () => {
      calls++;
      throw pgError('40P01');
    }),
  );
  assert.equal(calls, 2);
});

test('no repite otros errores', async () => {
  let calls = 0;
  await assert.rejects(
    retryTransactionOnce(async () => {
      calls++;
      throw new Error('Esta invitación ya se usó');
    }),
  );
  assert.equal(calls, 1);
});
