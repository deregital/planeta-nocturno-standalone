'use client';

import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { formatZonedDateTime } from '@/lib/format-date';
import {
  countGuests,
  enteredPercent,
  groupGuests,
  isEntryWindowLive,
  matchesFilter,
  matchesSearch,
  sortGuests,
  type Guest,
  type GuestCount,
  type GuestFilter,
} from '@/lib/my-guests';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

const TIME_ZONE = 'America/Argentina/Buenos_Aires';
/** Con más invitados que esto aparece el buscador. */
const SEARCH_FROM = 8;
const REFRESH_MS = 30_000;
/** Invitados (o integrantes del equipo) por página: la lista no empuja lo de abajo. */
const PAGE_SIZE = 10;
const LIST_ID = 'my-guests-list';

/**
 * Página actual de una lista. Si la lista se achica (filtro, búsqueda) y la
 * página queda vacía, muestra la última que tiene algo.
 */
function usePage<T>(items: T[]) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  return {
    items: items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE),
    page: current,
    pageCount,
    setPage,
    from: current * PAGE_SIZE + 1,
    to: Math.min((current + 1) * PAGE_SIZE, items.length),
    total: items.length,
  };
}

function Pager({
  pager,
  label,
  className,
}: {
  pager: ReturnType<typeof usePage<unknown>>;
  label: string;
  className?: string;
}) {
  if (pager.pageCount <= 1) return null;
  return (
    <nav
      aria-label={`Páginas de ${label}`}
      className={cn(
        'flex items-center justify-between gap-2 px-3 py-2 text-sm text-accent',
        className,
      )}
    >
      <Button
        variant='ghost'
        size='icon'
        aria-label='Página anterior'
        disabled={pager.page === 0}
        onClick={() => pager.setPage(pager.page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span className='min-w-0 text-center tabular-nums'>
        {pager.from}–{pager.to} de {pager.total}
      </span>
      <Button
        variant='ghost'
        size='icon'
        aria-label='Página siguiente'
        disabled={pager.page >= pager.pageCount - 1}
        onClick={() => pager.setPage(pager.page + 1)}
      >
        <ChevronRight />
      </Button>
    </nav>
  );
}

/**
 * Pestañita que cuelga pegada del recuadro de arriba (la lista abierta o los
 * filtros con la lista cerrada). El -mt-3 anula el gap-3 del contenedor.
 */
function ListToggle({
  open,
  onToggle,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const label = open ? 'Ocultar los nombres' : 'Ver los nombres';
  return (
    <button
      type='button'
      aria-expanded={open}
      aria-controls={LIST_ID}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={cn(
        '-mt-3 flex w-full py-1.5 items-center justify-center rounded-b-md border border-t-0 border-stroke/70 bg-white text-accent/60 transition-colors hover:bg-accent-ultra-light hover:text-accent',
        className,
      )}
    >
      <ChevronUp
        className={cn('size-4 transition-transform', !open && 'rotate-180')}
        aria-hidden
      />
    </button>
  );
}

/** Las escaneadas fuera de horario tienen su propio botón, sólo si hay. */
const FILTERS: {
  value: Exclude<GuestFilter, 'outsideWindow'>;
  label: string;
}[] = [
  { value: 'all', label: 'Todos' },
  { value: 'missing', label: 'Faltan entrar' },
  { value: 'entered', label: 'Entraron' },
];

function EnteredCount({ count }: { count: GuestCount }) {
  return (
    <p className='text-accent'>
      <span className='text-3xl font-bold tabular-nums'>{count.entered}</span>
      <span className='text-lg tabular-nums'> de {count.valid} </span>
      <span className='text-lg'>
        {count.entered === 1 ? 'entró' : 'entraron'}
      </span>
    </p>
  );
}

/**
 * Barra de lo que entró. Con ancho y no con translateX (como Progress): así no
 * queda una caja corrida fuera de la pantalla.
 */
function EnteredBar({
  count,
  className,
}: {
  count: GuestCount;
  className?: string;
}) {
  return (
    <div
      role='progressbar'
      aria-valuemin={0}
      aria-valuemax={count.valid}
      aria-valuenow={count.entered}
      aria-label={`${count.entered} de ${count.valid} entraron`}
      className={cn('h-2 w-full rounded-full bg-accent/20', className)}
    >
      <div
        className='h-full rounded-full bg-accent transition-[width]'
        style={{ width: `${enteredPercent(count)}%` }}
      />
    </div>
  );
}

function GuestStatusLabel({ guest }: { guest: Guest }) {
  if (guest.status === 'entered' && guest.entryAt) {
    return (
      <span className='flex flex-col items-end'>
        <span className='font-medium text-green-700'>Entró</span>
        <span className='tabular-nums text-accent/70'>
          {formatZonedDateTime(guest.entryAt, TIME_ZONE, 'HH:mm')}
        </span>
      </span>
    );
  }
  if (guest.status === 'outsideWindow' && guest.entryAt) {
    return (
      <span className='flex flex-col items-end'>
        <span
          className='font-medium text-amber-700'
          title='Se escaneó fuera del horario del evento: no cuenta como ingreso ni falta entrar'
        >
          Fuera de horario
        </span>
        <span className='tabular-nums text-accent/70'>
          {formatZonedDateTime(guest.entryAt, TIME_ZONE, 'dd/MM HH:mm')}
        </span>
      </span>
    );
  }
  return <span className='text-accent/60'>Falta entrar</span>;
}

function GuestIcon({ guest }: { guest: Guest }) {
  if (guest.status === 'entered') {
    return (
      <CircleCheck className='size-5 shrink-0 text-green-600' aria-hidden />
    );
  }
  if (guest.status === 'outsideWindow') {
    return (
      <CircleAlert className='size-5 shrink-0 text-amber-600' aria-hidden />
    );
  }
  return (
    <CircleDashed className='size-5 shrink-0 text-accent/40' aria-hidden />
  );
}

function GuestList({
  guests,
  showTicketType,
  emptyMessage,
}: {
  guests: Guest[];
  showTicketType: boolean;
  emptyMessage: string;
}) {
  const pager = usePage(guests);
  if (guests.length === 0) {
    return <p className='p-4 text-center text-accent/70'>{emptyMessage}</p>;
  }
  return (
    <>
      <ul className='divide-y divide-stroke/70'>
        {pager.items.map((guest) => {
          const details = [
            showTicketType ? guest.ticketTypeName : null,
            guest.codeShortId !== null ? `#${guest.codeShortId}` : null,
            guest.sharedWith ? `para ${guest.sharedWith}` : null,
          ].filter(Boolean);
          return (
            <li key={guest.id} className='flex items-center gap-3 px-3 py-2.5'>
              <GuestIcon guest={guest} />
              <div className='min-w-0 flex-1'>
                <p className='truncate font-medium text-accent'>
                  {guest.fullName}
                </p>
                {details.length > 0 && (
                  <p className='truncate text-sm text-accent/70'>
                    {details.join(' · ')}
                  </p>
                )}
              </div>
              <div className='shrink-0 text-right text-sm'>
                <GuestStatusLabel guest={guest} />
              </div>
            </li>
          );
        })}
      </ul>
      <Pager
        pager={pager}
        label='invitados'
        className='border-t border-stroke/70'
      />
    </>
  );
}

function emptyMessageFor(filter: GuestFilter, searching: boolean) {
  if (searching) return 'Nadie con ese nombre.';
  if (filter === 'missing') return 'No falta entrar nadie.';
  if (filter === 'entered') return 'Todavía no entró nadie.';
  if (filter === 'outsideWindow') return 'Ninguna escaneada fuera de horario.';
  return 'Sin invitados.';
}

export function MyGuests({
  eventId,
  isTeamLead,
}: {
  eventId: string;
  isTeamLead: boolean;
}) {
  const { data, isLoading, isError } = trpc.organizer.getMyGuests.useQuery(
    eventId,
    {
      // Durante el evento se actualiza solo; antes y después no cambia.
      refetchInterval: (query) =>
        query.state.data && isEntryWindowLive(query.state.data.entryWindow)
          ? REFRESH_MS
          : false,
    },
  );
  const [filter, setFilter] = useState<GuestFilter>('all');
  const [search, setSearch] = useState('');
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  // Plegada queda sólo la cuenta de cuántos entraron, sin los nombres.
  const [listOpen, setListOpen] = useState(true);

  const guests = useMemo(() => data?.guests ?? [], [data]);
  const total = useMemo(() => countGuests(guests), [guests]);
  const groups = useMemo(
    () => (data?.isTeam ? groupGuests(guests, data.organizers) : []),
    [data, guests],
  );
  const showTicketType = useMemo(
    () => new Set(guests.map((guest) => guest.ticketTypeName)).size > 1,
    [guests],
  );
  const visible = (list: Guest[]) =>
    list.filter(
      (guest) => matchesFilter(guest, filter) && matchesSearch(guest, search),
    );

  const title = isTeamLead ? 'Invitados de tu equipo' : 'Mis invitados';
  const searching = search.trim() !== '';
  const emptyMessage = emptyMessageFor(filter, searching);
  // Al buscar quedan sólo los integrantes con algún resultado.
  const shownGroups = groups.filter(
    (group) => !searching || visible(group.guests).length > 0,
  );
  const groupPager = usePage(shownGroups);
  // Todos = Faltan entrar + Entraron + escaneadas fuera de horario, como en
  // las demás pantallas (nightMetrics).
  const filterCount: Record<GuestFilter, number> = {
    all: total.valid,
    missing: total.pending,
    entered: total.entered,
    outsideWindow: total.outsideWindow,
  };
  const outsideActive = filter === 'outsideWindow';

  return (
    <section className='mx-auto flex w-full max-w-3xl flex-col gap-3 px-4'>
      <h2 className='mt-4 text-3xl font-bold text-accent'>{title}</h2>

      {isLoading && (
        <div className='flex flex-col gap-2'>
          <Skeleton className='h-9 w-40' />
          <Skeleton className='h-2 w-full' />
          <Skeleton className='h-24 w-full' />
        </div>
      )}
      {isError && (
        <p className='text-accent/70'>
          No pudimos cargar tus invitados. Probá de nuevo en un rato.
        </p>
      )}

      {data && guests.length === 0 && (
        <p className='text-accent/70'>
          {data.isTeam
            ? 'Tu equipo todavía no tiene invitados en este evento.'
            : 'Todavía no tenés invitados en este evento.'}
        </p>
      )}

      {data && guests.length > 0 && (
        <>
          <div className='flex flex-col gap-2'>
            <EnteredCount count={total} />
            <EnteredBar count={total} />
          </div>

          <div
            role='group'
            aria-label='Filtrar invitados'
            className={cn(
              'grid grid-cols-3 gap-1 rounded-lg border border-stroke bg-white p-1',
              // Cerrada, la pestaña cuelga pegada abajo.
              !listOpen && 'rounded-b-none',
            )}
          >
            {FILTERS.map((option) => {
              const active = filter === option.value;
              return (
                <button
                  key={option.value}
                  type='button'
                  aria-pressed={active}
                  onClick={() => setFilter(option.value)}
                  className={cn(
                    'flex min-w-0 flex-col items-center rounded-md px-1 py-1.5 text-sm leading-tight transition-colors',
                    active
                      ? 'bg-accent text-on-accent'
                      : 'text-accent hover:bg-accent-ultra-light',
                  )}
                >
                  <span className='text-base font-semibold tabular-nums'>
                    {filterCount[option.value]}
                  </span>
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
          {!listOpen && (
            <ListToggle
              open={false}
              onToggle={() => setListOpen(true)}
              className='rounded-b-lg border-stroke'
            />
          )}

          {total.outsideWindow > 0 && (
            <button
              type='button'
              aria-pressed={outsideActive}
              onClick={() => setFilter(outsideActive ? 'all' : 'outsideWindow')}
              className={cn(
                'flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                outsideActive
                  ? 'bg-amber-100 text-amber-900'
                  : 'text-accent/80 hover:bg-accent-ultra-light',
              )}
            >
              <CircleAlert
                className='mt-0.5 size-4 shrink-0 text-amber-600'
                aria-hidden
              />
              <span>
                <span className='font-semibold tabular-nums'>
                  {total.outsideWindow}
                </span>{' '}
                {total.outsideWindow === 1
                  ? 'escaneada fuera de horario: no cuenta como ingreso.'
                  : 'escaneadas fuera de horario: no cuentan como ingreso.'}
              </span>
            </button>
          )}

          {listOpen && (
            <div id={LIST_ID} className='flex flex-col gap-3'>
              {guests.length > SEARCH_FROM && (
                <div className='relative'>
                  <Search
                    className='pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-accent/50'
                    aria-hidden
                  />
                  <Input
                    type='search'
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={
                      data.inviteCondition === 'INVITATION'
                        ? 'Buscar por nombre o #código'
                        : 'Buscar por nombre'
                    }
                    aria-label='Buscar invitado'
                    className='pl-9'
                  />
                </div>
              )}

              {groups.length > 1 ? (
                <Accordion
                  type='multiple'
                  // Al buscar se abren todos: si no, el resultado queda escondido.
                  value={
                    searching
                      ? shownGroups.map((group) => group.id)
                      : openGroups
                  }
                  onValueChange={setOpenGroups}
                  className='flex flex-col gap-2 [&>*:last-child]:rounded-b-none'
                >
                  {groupPager.items.map((group) => {
                    const list = visible(group.guests);
                    return (
                      <AccordionItem
                        key={group.id}
                        value={group.id}
                        className='rounded-md border border-stroke/70 bg-white'
                      >
                        <AccordionTrigger
                          className='items-center bg-transparent px-3 py-3 text-accent hover:no-underline'
                          chevronClassName='text-accent'
                        >
                          <span className='flex min-w-0 flex-1 flex-col gap-1.5'>
                            <span className='flex min-w-0 items-baseline justify-between gap-3'>
                              <span className='truncate text-base font-semibold'>
                                {group.name}
                                {group.isMe && (
                                  <span className='font-normal text-accent/70'>
                                    {' '}
                                    (vos)
                                  </span>
                                )}
                              </span>
                              <span className='shrink-0 text-sm tabular-nums'>
                                {group.entered} de {group.valid}
                              </span>
                            </span>
                            <EnteredBar count={group} className='h-1.5' />
                          </span>
                        </AccordionTrigger>
                        <AccordionContent
                          contentClassName='mt-0 w-full rounded-none border-0 border-t border-stroke/70'
                          className='bg-white p-0'
                        >
                          <GuestList
                            key={`${filter}:${search}`}
                            guests={list}
                            showTicketType={showTicketType}
                            emptyMessage={emptyMessage}
                          />
                        </AccordionContent>
                      </AccordionItem>
                    );
                  })}
                  {groupPager.pageCount > 1 && (
                    <div className='rounded-md border border-stroke/70 bg-white'>
                      <Pager pager={groupPager} label='integrantes' />
                    </div>
                  )}
                </Accordion>
              ) : (
                <div className='rounded-t-md border border-stroke/70 bg-white'>
                  <GuestList
                    key={`${filter}:${search}`}
                    guests={visible(sortGuests(guests))}
                    showTicketType={showTicketType}
                    emptyMessage={emptyMessage}
                  />
                </div>
              )}
              <ListToggle open onToggle={() => setListOpen(false)} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
