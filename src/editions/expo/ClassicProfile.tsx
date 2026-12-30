'use client';

import dynamic from 'next/dynamic';

/** La pantalla de siempre, bajada sólo si hace falta. */
export const ClassicProfile = dynamic(
  () => import('@/app/(backoffice)/profile/client'),
);
