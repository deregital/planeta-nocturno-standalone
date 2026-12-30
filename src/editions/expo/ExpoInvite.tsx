'use client';

import { ChevronRight, Copy, Send } from 'lucide-react';
import { type Route } from 'next';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { WhatsApp } from '@/components/icons/WhatsApp';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CARD_CLASS,
  ExpoPage,
  ICON_BUTTON_CLASS,
  PRIMARY_BUTTON_CLASS,
} from '@/editions/expo/ui';
import {
  type InvitationCode,
  useInvitationCodes,
} from '@/features/invitations/useInvitationCodes';
import {
  countGuests,
  enteredPercent,
  isEntryWindowLive,
} from '@/lib/my-guests';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

const LinkQr = dynamic(() => import('@/editions/expo/LinkQr'), {
  loading: () => <div className='size-52 max-w-full' />,
});
const ShareCodeDrawer = dynamic(() =>
  import('@/components/organization/event/ShareCodeDrawer').then(
    (module) => module.ShareCodeDrawer,
  ),
);

type InviteEvent = {
  id: string;
  slug: string;
  name: string;
  isPast: boolean;
  /** Eventos con link: el del organizador. */
  link: string | null;
  /** Eventos por invitación: sus códigos, de una persona cada uno. */
  codes: InvitationCode[] | null;
};

export function ExpoInvite({
  events,
  event,
}: {
  events: { slug: string; name: string }[];
  event: InviteEvent | null;
}) {
  const router = useRouter();

  if (!event) {
    return (
      <ExpoPage title='Invitar'>
        <Notice>Todavía no te asignaron a ningún evento.</Notice>
      </ExpoPage>
    );
  }

  return (
    <ExpoPage
      title='Invitar'
      subtitle={events.length > 1 ? undefined : event.name}
      className='max-w-md'
    >
      {events.length > 1 && (
        <Select
          value={event.slug}
          onValueChange={(slug) =>
            router.push(
              `/organization?evento=${encodeURIComponent(slug)}` as Route,
            )
          }
        >
          <SelectTrigger
            aria-label='Evento'
            className='h-11! w-full min-w-0 rounded-[10px] border-neutral-900/15 bg-white'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {events.map((item) => (
              <SelectItem key={item.slug} value={item.slug}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {event.isPast ? (
        <Notice>Este evento ya terminó.</Notice>
      ) : event.link ? (
        <ShareLink link={event.link} eventName={event.name} />
      ) : event.codes ? (
        <ShareCodes event={event} codes={event.codes} />
      ) : (
        <Notice>En este evento se invita desde el detalle.</Notice>
      )}

      <GuestsSummary eventId={event.id} />

      <Link
        href={`/organization/event/${event.slug}` as Route}
        className={cn(
          CARD_CLASS,
          'flex min-w-0 items-center gap-3 px-4 py-3 hover:bg-neutral-100',
        )}
      >
        <span className='flex min-w-0 flex-1 flex-col gap-1'>
          <span className='text-[15px] leading-5 font-medium'>
            Detalle del evento
          </span>
          <span className='text-[13px] leading-4 text-neutral-600'>
            Tus invitados con nombre y todo lo demás
          </span>
        </span>
        <ChevronRight
          className='size-[18px] shrink-0 text-neutral-600'
          strokeWidth={1.5}
        />
      </Link>
    </ExpoPage>
  );
}

function ShareLink({ link, eventName }: { link: string; eventName: string }) {
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(
    `Te invito a ${eventName}. Sacá tu ticket acá: ${link}`,
  )}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copiado');
    } catch {
      toast.error('No se pudo copiar el link');
    }
  }

  return (
    <section className={cn(CARD_CLASS, 'flex min-w-0 flex-col gap-3 p-4')}>
      <div className='flex justify-center'>
        <LinkQr link={link} eventName={eventName} />
      </div>
      <p className='text-center text-[13px] text-neutral-600'>
        Quien saque su ticket con este QR o link queda como invitado tuyo
      </p>
      <div className='flex items-center gap-2'>
        <a
          href={whatsapp}
          target='_blank'
          rel='noopener noreferrer'
          className={cn(PRIMARY_BUTTON_CLASS, 'flex-1 px-2')}
        >
          <WhatsApp color='currentColor' />
          Compartir por WhatsApp
        </a>
        <button
          type='button'
          aria-label='Copiar link'
          onClick={() => void copy()}
          className={ICON_BUTTON_CLASS}
        >
          <Copy className='size-[18px]' strokeWidth={1.5} />
        </button>
      </div>
    </section>
  );
}

function ShareCodes({
  event,
  codes: initialCodes,
}: {
  event: InviteEvent;
  codes: InvitationCode[];
}) {
  const { codes, pending, setShared, saveName } = useInvitationCodes({
    eventId: event.id,
    initialCodes,
  });
  const [sharing, setSharing] = useState<InvitationCode | null>(null);
  const [drawerUsed, setDrawerUsed] = useState(false);

  if (codes.length === 0) {
    return <Notice>No tenés invitaciones para este evento.</Notice>;
  }

  return (
    <section className={cn(CARD_CLASS, 'flex min-w-0 flex-col gap-3 p-4')}>
      <div className='flex flex-col gap-1'>
        <p className='text-[28px] leading-8 font-medium tabular-nums'>
          {pending.length}
        </p>
        <p className='text-[13px] text-neutral-600'>
          {pending.length === 1
            ? `invitación sin compartir, de ${codes.length}`
            : `invitaciones sin compartir, de ${codes.length}`}
          . Cada una es para una sola persona.
        </p>
      </div>
      <button
        type='button'
        disabled={pending.length === 0}
        onClick={() => {
          setDrawerUsed(true);
          setSharing(pending[0]);
        }}
        className={PRIMARY_BUTTON_CLASS}
      >
        <Send className='size-[18px] shrink-0' strokeWidth={1.5} />
        Compartir una invitación
      </button>
      {drawerUsed && (
        <ShareCodeDrawer
          code={sharing}
          eventName={event.name}
          eventSlug={event.slug}
          onClose={() => setSharing(null)}
          onSaveName={saveName}
          onShared={(code, copied) => setShared(code, true, copied)}
        />
      )}
    </section>
  );
}

const REFRESH_MS = 30_000;

/** Cuántos sacaron su ticket y cuántos vinieron: las cuentas de "Mis invitados". */
function GuestsSummary({ eventId }: { eventId: string }) {
  const { data, isError } = trpc.organizer.getMyGuests.useQuery(eventId, {
    refetchInterval: (query) =>
      query.state.data && isEntryWindowLive(query.state.data.entryWindow)
        ? REFRESH_MS
        : false,
  });
  const count = useMemo(() => (data ? countGuests(data.guests) : null), [data]);
  if (isError) {
    return <Notice>No pudimos cargar tus invitados.</Notice>;
  }
  const percent = count ? Math.round(enteredPercent(count)) : 0;

  return (
    <section
      aria-label={data?.isTeam ? 'Invitados de tu equipo' : 'Mis invitados'}
      className={cn(CARD_CLASS, 'flex min-w-0 flex-col gap-3 p-4')}
    >
      {data?.isTeam && (
        <p className='text-[13px] text-neutral-600'>Vos y tu equipo</p>
      )}
      <dl className='grid grid-cols-2 gap-4'>
        <Stat label='Se registraron' value={count?.valid} dot='bg-button/25' />
        <Stat
          label='Vinieron'
          value={count?.entered}
          dot='bg-button'
          extra={count && count.valid > 0 ? `${percent} %` : undefined}
        />
      </dl>
      <div className='h-2 overflow-hidden rounded-full bg-button/25'>
        <div
          className='h-full rounded-full bg-button transition-[width]'
          style={{ width: `${percent}%` }}
        />
      </div>
    </section>
  );
}

function Stat({
  label,
  value,
  dot,
  extra,
}: {
  label: string;
  value: number | undefined;
  dot: string;
  extra?: string;
}) {
  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <dt className='flex items-center gap-2 text-[13px] text-neutral-600'>
        <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden />
        {label}
      </dt>
      <dd className='flex flex-wrap items-baseline gap-x-2'>
        <span className='text-[28px] leading-8 font-medium tabular-nums'>
          {value ?? '–'}
        </span>
        {extra && <span className='text-[15px] text-neutral-600'>{extra}</span>}
      </dd>
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      className={cn(
        CARD_CLASS,
        'px-4 py-6 text-center text-[15px] text-neutral-600',
      )}
    >
      {children}
    </p>
  );
}
