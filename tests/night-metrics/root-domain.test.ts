/**
 * El dominio raíz de una instancia multi-tenant: el middleware deja pasar
 * sólo los dos pedidos de Pluto (y la landing); cualquier otra ruta, también
 * otras de /api/pluto, da 404 sin llegar a la app.
 */
import '@tests/load/bootstrap';
import '@tests/night-metrics/env-multi-tenant';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NextRequest } from 'next/server';

import middleware from '@/middleware';

async function requestRoot(pathname: string, method = 'POST') {
  const request = new NextRequest(`https://pn.test${pathname}`, {
    method,
    headers: { host: 'pn.test', 'x-forwarded-proto': 'https' },
  });
  // authMiddleware(fn) recibe (request, event); el evento no se usa acá.
  const run = middleware as unknown as (
    request: NextRequest,
    event: unknown,
  ) => Promise<Response>;
  return run(request, {});
}

/** NextResponse.next() deja seguir el pedido con este header. */
const passesThrough = (response: Response) =>
  response.headers.get('x-middleware-next') === '1';

describe('middleware en el dominio raíz', () => {
  it('deja pasar la agenda y las métricas de Pluto', async () => {
    for (const pathname of [
      '/api/pluto/agenda',
      '/api/pluto/night-metrics',
      '/api/pluto/night-metrics/',
    ]) {
      const response = await requestRoot(pathname);
      assert.ok(passesThrough(response), `${pathname} tendría que pasar`);
    }
  });

  it('da 404 en cualquier otra ruta', async () => {
    for (const pathname of [
      '/api/pluto/calendar-events',
      '/api/pluto',
      '/api/pluto/agenda/otra',
      '/api/trpc/statistics.getStatistics',
      '/api/auth/session',
      '/admin',
      '/event/una-noche',
    ]) {
      const response = await requestRoot(pathname, 'GET');
      assert.equal(response.status, 404, `${pathname} tendría que dar 404`);
      assert.ok(!passesThrough(response), `${pathname} no tendría que pasar`);
    }
  });

  it('la raíz muestra la landing', async () => {
    const response = await requestRoot('/', 'GET');
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get('x-middleware-rewrite') ?? '',
      /\/landing$/,
    );
  });
});
