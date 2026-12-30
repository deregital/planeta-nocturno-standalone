'use client';

import dynamic from 'next/dynamic';

/** La pantalla de siempre, bajada sólo si hace falta. */
export const ClassicMyEvents = dynamic(
  () => import('@/app/(backoffice)/organization/client'),
);
