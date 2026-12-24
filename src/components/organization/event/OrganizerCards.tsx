'use client';

import { useMemo } from 'react';

import { Card, CardContent } from '@/components/ui/card';
import { formatCount, formatPercent } from '@/lib/night-stats';
import {
  buildAdminOrganizerCards,
  buildChiefTeamOrganizerCards,
  type OrganizerCardClickPayload,
} from '@/lib/organizer-cards';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';

interface OrganizerCardsProps {
  event: NonNullable<RouterOutputs['events']['getBySlug']>;
  onOrganizerClick?: (payload: OrganizerCardClickPayload) => void;
  chiefOrganizerId?: string;
  /**
   * Eventos por invitación, vista del jefe: por organizador, códigos sin usar
   * y cuántos de esos ya compartió.
   */
  codeShares?: Record<string, { unused: number; shared: number }>;
}

/** Ancho de un tramo de la barra, sobre el total de tickets del organizador. */
function share(count: number, total: number) {
  return total > 0 ? `${Math.min(100, (count / total) * 100)}%` : '0%';
}

/**
 * Lo emitido en grande y una barra partida: emitidos, y si hay datos de
 * códigos, los compartidos que nadie usó todavía y los sin compartir.
 */
function OrganizerProgress({
  emitted,
  total,
  percent,
  codes,
}: {
  emitted: number;
  total: number;
  percent: number;
  codes?: { unused: number; shared: number };
}) {
  const shared = codes ? Math.min(codes.shared, codes.unused) : 0;
  const notShared = codes ? codes.unused - shared : 0;
  const segments = [
    {
      key: 'emitted',
      count: emitted,
      label: 'emitidos',
      className: 'bg-accent',
    },
    ...(codes
      ? [
          {
            key: 'shared',
            count: shared,
            label: 'compartidos',
            className: 'bg-accent/45',
          },
          {
            key: 'notShared',
            count: notShared,
            label: 'sin compartir',
            className: 'bg-accent/15 ring-1 ring-inset ring-accent/20',
          },
        ]
      : []),
  ];

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-baseline justify-between gap-3'>
        <p className='text-accent tabular-nums'>
          <span className='text-3xl font-bold'>{formatCount(emitted)}</span>
          <span className='text-base text-muted-foreground'>
            {' '}
            / {formatCount(total)}
          </span>
        </p>
        <span className='text-sm font-medium tabular-nums text-muted-foreground'>
          {formatPercent(percent)}
        </span>
      </div>
      <div
        role='img'
        aria-label={segments
          .map((segment) => `${segment.count} ${segment.label}`)
          .join(', ')}
        className='flex h-2 w-full overflow-hidden rounded-full bg-accent/15'
      >
        {segments
          .filter((segment) => segment.key !== 'notShared')
          .map((segment) => (
            <div
              key={segment.key}
              className={cn('h-full', segment.className)}
              style={{ width: share(segment.count, total) }}
            />
          ))}
      </div>
      {codes ? (
        <ul className='flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground'>
          {segments.map((segment) => (
            <li key={segment.key} className='flex items-center gap-1.5'>
              <span
                aria-hidden
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  segment.className,
                )}
              />
              <span className='tabular-nums'>
                <span className='font-semibold text-accent'>
                  {formatCount(segment.count)}
                </span>{' '}
                {segment.label}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className='text-xs text-muted-foreground'>tickets emitidos</p>
      )}
    </div>
  );
}

export function OrganizerCards({
  event,
  onOrganizerClick,
  chiefOrganizerId,
  codeShares,
}: OrganizerCardsProps) {
  const organizers = useMemo(() => {
    if (chiefOrganizerId) {
      return buildChiefTeamOrganizerCards(event, chiefOrganizerId);
    }
    return buildAdminOrganizerCards(event);
  }, [event, chiefOrganizerId]);

  if (organizers.length === 0) {
    return null;
  }

  return (
    <div className='w-[calc(100vw-16px)] md:w-[calc(100vw-16px-var(--sidebar-width))] mx-auto px-4'>
      <div className='overflow-x-auto'>
        <div className='flex gap-4 min-w-max pb-2'>
          {organizers.map((organizer) => (
            <Card
              key={organizer.id}
              className={cn(
                'min-w-[220px] transition-all hover:shadow-md',
                onOrganizerClick &&
                  'cursor-pointer hover:bg-accent-ultra-light',
                organizer.emittedCount > 0
                  ? 'border-green-500'
                  : 'border-red-500',
              )}
              onClick={
                onOrganizerClick
                  ? () =>
                      onOrganizerClick({
                        searchLabel: organizer.fullName,
                        invitedByIds: organizer.filterInvitedByIds,
                      })
                  : undefined
              }
            >
              <CardContent>
                <div className='flex flex-col gap-2'>
                  <h3 className='font-semibold text-lg truncate max-w-[200px]'>
                    {organizer.isChief && (
                      <span className='mr-1' aria-hidden>
                        👤
                      </span>
                    )}
                    {organizer.fullName}
                  </h3>
                  <OrganizerProgress
                    emitted={organizer.emittedCount}
                    total={organizer.maxEmitible}
                    percent={organizer.emissionPercent}
                    codes={
                      codeShares
                        ? (codeShares[organizer.id] ?? { unused: 0, shared: 0 })
                        : undefined
                    }
                  />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
