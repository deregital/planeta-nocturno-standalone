import { type NextRequest, NextResponse } from 'next/server';

import { resolveEditionRoute } from '@/editions/routing';
import { type Edition } from '@/editions/types';

/** Manda a la pantalla propia de la edition, si la tiene. La URL no cambia. */
export function routeByEdition(
  request: NextRequest,
  headers: Headers,
  edition: Edition,
) {
  const route = resolveEditionRoute(edition, request.nextUrl.pathname);

  if (route.type === 'hidden') {
    return new NextResponse('Página no encontrada', { status: 404 });
  }
  if (route.type === 'default') {
    return NextResponse.next({ request: { headers } });
  }

  const url = request.nextUrl.clone();
  url.pathname = route.pathname;
  return NextResponse.rewrite(url, { request: { headers } });
}
