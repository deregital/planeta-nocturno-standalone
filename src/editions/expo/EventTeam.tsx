'use client';

import { ChevronRight } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { CARD_CLASS, Notice, SECONDARY_BUTTON_CLASS } from '@/editions/expo/ui';
import { useMyGuests } from '@/features/guests/useMyGuests';
import { countGuests, enteredPercent } from '@/lib/my-guests';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

const OrganizerDistribution = dynamic(() =>
  import('@/components/event/individual/OrganizerDistribution').then(
    (module) => module.OrganizerDistribution,
  ),
);

type FullEvent = NonNullable<RouterOutputs['events']['getBySlug']>;

/** Cómo viene cada integrante del equipo en el evento. */
export function EventTeam({
  event,
  hasCodes,
  canDistribute,
  onSelect,
}: {
  event: { id: string; slug: string };
  hasCodes: boolean;
  canDistribute: boolean;
  onSelect: (organizerId: string) => void;
}) {
  const utils = trpc.useUtils();
  const { data, isError } = useMyGuests(event.id);
  const { data: codeShares } = trpc.organizer.getTeamCodeShares.useQuery(
    event.id,
    { enabled: hasCodes },
  );
  const [loading, setLoading] = useState(false);
  const [distributing, setDistributing] = useState<FullEvent | null>(null);

  const members = useMemo(
    () =>
      (data?.organizers ?? [])
        .map((organizer) => ({
          ...organizer,
          ...countGuests(
            data!.guests.filter((guest) => guest.organizerId === organizer.id),
          ),
        }))
        .sort(
          (a, b) =>
            Number(b.isMe) - Number(a.isMe) ||
            b.valid - a.valid ||
            a.name.localeCompare(b.name, 'es'),
        ),
    [data],
  );

  async function openDistribution() {
    setLoading(true);
    try {
      const full = await utils.events.getBySlug.fetch(event.slug, {
        staleTime: 0,
      });
      if (!full) throw new Error('Evento no encontrado');
      setDistributing(full);
    } catch {
      toast.error('No pudimos abrir el reparto. Probá de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  if (isError) return <Notice>No pudimos cargar tu equipo.</Notice>;
  if (!data) return <Notice>Cargando tu equipo…</Notice>;

  return (
    <>
      {canDistribute && (
        <button
          type='button'
          disabled={loading}
          onClick={() => void openDistribution()}
          className={SECONDARY_BUTTON_CLASS}
        >
          {loading ? 'Abriendo…' : 'Repartir invitaciones'}
        </button>
      )}
      <ul aria-label='Equipo' className={cn(CARD_CLASS, 'overflow-hidden')}>
        {members.map((member) => {
          const codes = codeShares?.[member.id];
          return (
            <li
              key={member.id}
              className='border-t border-neutral-900/10 first:border-t-0'
            >
              <button
                type='button'
                onClick={() => onSelect(member.id)}
                className='flex w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50'
              >
                <span className='flex min-w-0 flex-1 flex-col gap-2'>
                  <span className='flex min-w-0 items-baseline justify-between gap-3'>
                    <span className='truncate text-[15px] leading-5 font-medium'>
                      {member.name}
                      {member.isMe && (
                        <span className='font-normal text-neutral-600'>
                          {' '}
                          (vos)
                        </span>
                      )}
                    </span>
                    <span className='shrink-0 text-[13px] text-neutral-600 tabular-nums'>
                      {member.valid === 0
                        ? 'Sin invitados'
                        : `Vinieron ${member.entered} de ${member.valid}`}
                    </span>
                  </span>
                  <span className='h-1.5 overflow-hidden rounded-full bg-button/25'>
                    <span
                      className='block h-full rounded-full bg-button'
                      style={{ width: `${enteredPercent(member)}%` }}
                    />
                  </span>
                  {codes && (
                    <span className='text-[13px] leading-4 text-neutral-600'>
                      {codes.unused === 0
                        ? 'Usó todas sus invitaciones'
                        : `Sin compartir: ${codes.unused - codes.shared} · Compartidas sin usar: ${codes.shared}`}
                    </span>
                  )}
                </span>
                <ChevronRight
                  className='size-[18px] shrink-0 text-neutral-600'
                  strokeWidth={1.5}
                />
              </button>
            </li>
          );
        })}
      </ul>

      {distributing && (
        <OrganizerDistribution
          event={distributing}
          onClose={() => {
            setDistributing(null);
            void utils.organizer.getTeamCodeShares.invalidate(event.id);
          }}
        />
      )}
    </>
  );
}
