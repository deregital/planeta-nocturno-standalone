'use client';

import { CircleAlert, Download } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { useCan } from '@/components/rbac/PermissionsProvider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CARD_CLASS,
  ICON_BUTTON_CLASS,
  Notice,
  SearchBox,
  SECONDARY_BUTTON_CLASS,
  Segmented,
} from '@/editions/expo/ui';
import { useMyGuests } from '@/features/guests/useMyGuests';
import { formatZonedDateTime } from '@/lib/format-date';
import {
  countGuests,
  type Guest,
  type GuestFilter,
  matchesFilter,
  matchesSearch,
  sortGuests,
} from '@/lib/my-guests';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

const GuestDetail = dynamic(() => import('@/editions/expo/GuestDetail'), {
  ssr: false,
});

const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const PAGE_SIZE = 50;
const WHOLE_TEAM = 'todos';

const EMPTY_MESSAGE: Record<GuestFilter, string> = {
  all: 'Todavía no se registró nadie.',
  missing: 'No falta nadie.',
  entered: 'Todavía no vino nadie.',
  outsideWindow: 'Nadie se escaneó fuera de horario.',
};

export function EventGuests({
  event,
  member,
  onMember,
}: {
  event: { id: string; name: string };
  /** De quién se ven los invitados; `null`, de todo el equipo. */
  member: string | null;
  onMember: (id: string | null) => void;
}) {
  const { data, isError } = useMyGuests(event.id);
  const utils = trpc.useUtils();
  const canExport = useCan('exports:tables');
  const [filter, setFilter] = useState<GuestFilter>('all');
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const organizers = useMemo(
    () =>
      new Map(
        data?.organizers.map(({ id, name, isMe }) => [id, isMe ? 'Vos' : name]),
      ),
    [data],
  );
  const guests = useMemo(
    () =>
      sortGuests(data?.guests ?? []).filter(
        (guest) => member === null || guest.organizerId === member,
      ),
    [data, member],
  );
  const count = useMemo(() => countGuests(guests), [guests]);
  const manyTypes =
    new Set(guests.map((guest) => guest.ticketTypeName)).size > 1;

  if (isError) {
    return (
      <Notice>
        No pudimos cargar tus invitados. Probá de nuevo en un rato.
      </Notice>
    );
  }
  if (!data) return <Notice>Cargando tus invitados…</Notice>;

  const filtered = guests.filter(
    (guest) => matchesFilter(guest, filter) && matchesSearch(guest, search),
  );
  const selectedGuest = data.guests.find((guest) => guest.id === selected);

  function change(next: { filter?: GuestFilter; search?: string }) {
    if (next.filter !== undefined) setFilter(next.filter);
    if (next.search !== undefined) setSearch(next.search);
    setVisible(PAGE_SIZE);
  }

  async function exportGuests() {
    setExporting(true);
    try {
      // La librería de Excel pesa: se baja recién al usarla.
      const [{ exportGuestsToXlsx }, tickets] = await Promise.all([
        import('@/features/guests/export-guests'),
        utils.emittedTickets.getByEventId.fetch({ eventId: event.id }),
      ]);
      exportGuestsToXlsx({
        guests: filtered,
        tickets,
        organizers: data?.isTeam ? organizers : null,
        eventName: event.name,
      });
    } catch {
      toast.error('No se pudo armar el Excel. Probá de nuevo.');
    } finally {
      setExporting(false);
    }
  }

  function details(guest: Guest) {
    return [
      data?.isTeam && member === null
        ? organizers.get(guest.organizerId)
        : null,
      manyTypes ? guest.ticketTypeName : null,
      guest.codeShortId !== null ? `#${guest.codeShortId}` : null,
      guest.sharedWith ? `para ${guest.sharedWith}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  return (
    <>
      {organizers.size > 1 && (
        <Select
          value={member ?? WHOLE_TEAM}
          onValueChange={(value) => {
            onMember(value === WHOLE_TEAM ? null : value);
            setVisible(PAGE_SIZE);
          }}
        >
          <SelectTrigger
            aria-label='De quién'
            className='h-11! w-full min-w-0 rounded-[10px] border-neutral-900/15 bg-white'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE_TEAM}>Todo el equipo</SelectItem>
            {[...organizers].map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Segmented
        label='Filtrar invitados'
        value={filter}
        onChange={(value) => change({ filter: value })}
        options={[
          { value: 'all', label: 'Todos', count: count.valid },
          { value: 'entered', label: 'Vinieron', count: count.entered },
          { value: 'missing', label: 'Faltan', count: count.pending },
        ]}
      />

      {guests.length > 0 && (
        <div className='flex min-w-0 items-center gap-2'>
          <SearchBox
            value={search}
            onChange={(value) => change({ search: value })}
            label='Buscar invitado'
            placeholder={
              data.inviteCondition === 'INVITATION'
                ? 'Nombre o #código'
                : 'Buscar por nombre'
            }
          />
          {canExport && (
            <button
              type='button'
              aria-label='Descargar Excel'
              disabled={exporting || filtered.length === 0}
              onClick={() => void exportGuests()}
              className={ICON_BUTTON_CLASS}
            >
              <Download className='size-[18px]' strokeWidth={1.5} />
            </button>
          )}
        </div>
      )}

      {count.outsideWindow > 0 && (
        <button
          type='button'
          aria-pressed={filter === 'outsideWindow'}
          onClick={() =>
            change({
              filter: filter === 'outsideWindow' ? 'all' : 'outsideWindow',
            })
          }
          className={cn(
            'flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] px-3 py-2 text-left text-[13px] leading-4',
            filter === 'outsideWindow'
              ? 'bg-amber-100 text-amber-900'
              : 'text-neutral-600',
          )}
        >
          <CircleAlert
            className='size-[18px] shrink-0 text-amber-600'
            strokeWidth={1.5}
          />
          {count.outsideWindow === 1
            ? '1 se escaneó fuera de horario: no cuenta como que vino.'
            : `${count.outsideWindow} se escanearon fuera de horario: no cuentan como que vinieron.`}
        </button>
      )}

      {filtered.length === 0 ? (
        <Notice>
          {search.trim() ? 'Nadie con ese nombre.' : EMPTY_MESSAGE[filter]}
        </Notice>
      ) : (
        <>
          {/* ph-mask: son datos personales, no van a los replays de PostHog. */}
          <ul
            aria-label='Invitados'
            className={cn(CARD_CLASS, 'ph-mask overflow-hidden')}
          >
            {filtered.slice(0, visible).map((guest) => {
              const detail = details(guest);
              return (
                <li
                  key={guest.id}
                  className='border-t border-neutral-900/10 first:border-t-0'
                >
                  <button
                    type='button'
                    onClick={() => setSelected(guest.id)}
                    className='flex min-h-14 w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-2.5 text-left hover:bg-neutral-50'
                  >
                    <span className='flex min-w-0 flex-1 flex-col gap-1'>
                      <span className='truncate text-[15px] leading-5 font-medium'>
                        {guest.fullName}
                      </span>
                      {detail && (
                        <span className='truncate text-[13px] leading-4 text-neutral-600'>
                          {detail}
                        </span>
                      )}
                    </span>
                    <GuestStatus guest={guest} />
                  </button>
                </li>
              );
            })}
          </ul>
          {filtered.length > visible && (
            <button
              type='button'
              onClick={() => setVisible((shown) => shown + PAGE_SIZE)}
              className={SECONDARY_BUTTON_CLASS}
            >
              Mostrar más
            </button>
          )}
        </>
      )}

      {selectedGuest && (
        <GuestDetail
          eventId={event.id}
          guest={selectedGuest}
          organizer={
            data.isTeam ? organizers.get(selectedGuest.organizerId) : undefined
          }
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}

function GuestStatus({ guest }: { guest: Guest }) {
  if (guest.status === 'pending' || !guest.entryAt) {
    return <span className='shrink-0 text-[13px] text-neutral-600'>Falta</span>;
  }
  const entered = guest.status === 'entered';
  return (
    <span className='flex shrink-0 flex-col items-end gap-1 text-[13px] leading-4'>
      <span
        className={cn(
          'font-medium',
          entered ? 'text-green-700' : 'text-amber-700',
        )}
      >
        {entered ? 'Vino' : 'Fuera de horario'}
      </span>
      <span className='text-neutral-600 tabular-nums'>
        {formatZonedDateTime(
          guest.entryAt,
          TIME_ZONE,
          entered ? 'HH:mm' : 'dd/MM HH:mm',
        )}
      </span>
    </span>
  );
}
