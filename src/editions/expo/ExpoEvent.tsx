'use client';

import { ChevronLeft, Copy, ScanLine } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { Word } from '@/components/instance/Word';
import { EventGuests } from '@/editions/expo/EventGuests';
import { EventInvitations } from '@/editions/expo/EventInvitations';
import { EventTeam } from '@/editions/expo/EventTeam';
import {
  CARD_CLASS,
  ExpoPage,
  ICON_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  Segmented,
} from '@/editions/expo/ui';
import {
  type InvitationCode,
  useInvitationCodes,
} from '@/features/invitations/useInvitationCodes';
import { cn } from '@/lib/utils';

type Section = 'guests' | 'codes' | 'links' | 'team';

const NO_CODES: InvitationCode[] = [];

/** El detalle de un evento para quien expone: su gente, primero. */
export function ExpoEvent({
  event,
  codes,
  links,
  isTeamLead,
  canDistribute,
  scanHref,
}: {
  event: { id: string; slug: string; name: string; subtitle: string };
  /** Eventos por invitación: sus códigos, de una persona cada uno. */
  codes: InvitationCode[] | null;
  /** Eventos con link: uno por tipo de ticket. */
  links: { name: string; url: string }[];
  isTeamLead: boolean;
  canDistribute: boolean;
  scanHref?: Route;
}) {
  const [section, setSection] = useState<Section>('guests');
  // Acá y no en la lista: lo compartido no se pierde al cambiar de sección.
  const invitations = useInvitationCodes({
    eventId: event.id,
    initialCodes: codes ?? NO_CODES,
  });
  const [member, setMember] = useState<string | null>(null);

  const sections: { value: Section; label: string }[] = [
    { value: 'guests', label: 'Invitados' },
  ];
  if (codes) sections.push({ value: 'codes', label: 'Invitaciones' });
  if (links.length > 0) sections.push({ value: 'links', label: 'Links' });
  if (isTeamLead) sections.push({ value: 'team', label: 'Equipo' });

  return (
    <div className='mx-auto w-full max-w-3xl min-w-0'>
      <Link
        href={`/organization?evento=${encodeURIComponent(event.slug)}` as Route}
        className='ml-2 inline-flex h-11 items-center gap-1 px-2 pt-2 text-[15px] text-neutral-600'
      >
        <ChevronLeft className='size-[18px]' strokeWidth={1.5} />
        Invitar
      </Link>
      <ExpoPage
        title={event.name}
        subtitle={event.subtitle || undefined}
        className='pt-1'
      >
        {scanHref && (
          <Link href={scanHref} className={SECONDARY_BUTTON_CLASS}>
            <ScanLine className='size-[18px] shrink-0' strokeWidth={1.5} />
            <Word of='doorScan' capital />
          </Link>
        )}

        {sections.length > 1 && (
          <Segmented
            label='Sección'
            options={sections}
            value={section}
            onChange={setSection}
          />
        )}

        {section === 'guests' && (
          <EventGuests event={event} member={member} onMember={setMember} />
        )}
        {section === 'codes' && (
          <EventInvitations event={event} invitations={invitations} />
        )}
        {section === 'links' && <TypeLinks links={links} />}
        {section === 'team' && (
          <EventTeam
            event={event}
            hasCodes={codes !== null}
            canDistribute={canDistribute}
            onSelect={(id) => {
              setMember(id);
              setSection('guests');
            }}
          />
        )}
      </ExpoPage>
    </div>
  );
}

function TypeLinks({ links }: { links: { name: string; url: string }[] }) {
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copiado');
    } catch {
      toast.error('No se pudo copiar el link');
    }
  }

  return (
    <>
      <p className='text-[13px] text-neutral-600'>
        Cada link lleva directo a ese tipo de ticket. Quien lo use queda como
        invitado tuyo.
      </p>
      <ul className={cn(CARD_CLASS, 'overflow-hidden')}>
        {links.map((link) => (
          <li
            key={link.url}
            className='flex min-w-0 items-center gap-3 border-t border-neutral-900/10 py-2 pr-2 pl-4 first:border-t-0'
          >
            <span className='min-w-0 flex-1 text-[15px] leading-5 font-medium break-words'>
              {link.name}
            </span>
            <button
              type='button'
              aria-label={`Copiar el link de ${link.name}`}
              onClick={() => void copy(link.url)}
              className={ICON_BUTTON_CLASS}
            >
              <Copy className='size-[18px]' strokeWidth={1.5} />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
