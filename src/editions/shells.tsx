'use client';

import type { EditionId } from '@/editions/types';

import { type Session } from 'next-auth';
import dynamic from 'next/dynamic';
import { type ComponentType, type ReactNode } from 'react';

import { type ContactCardData } from '@/lib/contacts/vcard';

export type EditionShellProps = {
  auth: Session;
  contactCard: ContactCardData;
  children: ReactNode;
};

/**
 * El armazón del panel de cada edition (barras y menú). Con `dynamic`, cada
 * plataforma baja sólo el suyo.
 */
const SHELLS: Partial<Record<EditionId, ComponentType<EditionShellProps>>> = {
  expo: dynamic(() => import('@/editions/expo/ExpoShell')),
};

export function EditionShell({
  edition,
  ...props
}: EditionShellProps & { edition: EditionId }) {
  const Shell = SHELLS[edition];
  if (!Shell) throw new Error(`La edition ${edition} no tiene armazón`);
  return <Shell {...props} />;
}
