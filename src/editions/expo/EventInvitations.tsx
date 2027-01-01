'use client';

import { EllipsisVertical } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  CARD_CLASS,
  ICON_BUTTON_CLASS,
  Notice,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  Segmented,
} from '@/editions/expo/ui';
import {
  type InvitationCode,
  type useInvitationCodes,
} from '@/features/invitations/useInvitationCodes';
import { cn } from '@/lib/utils';

const ShareCodeDrawer = dynamic(() =>
  import('@/components/organization/event/ShareCodeDrawer').then(
    (module) => module.ShareCodeDrawer,
  ),
);
const BulkShareDrawer = dynamic(() =>
  import('@/components/organization/event/BulkShareDrawer').then(
    (module) => module.BulkShareDrawer,
  ),
);

const PAGE_SIZE = 50;

export function EventInvitations({
  event,
  invitations: { codes, pending, shared, setShared, saveName, shareMany },
}: {
  event: { slug: string; name: string };
  invitations: ReturnType<typeof useInvitationCodes>;
}) {
  const [tab, setTab] = useState<'pending' | 'shared'>('pending');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [sharing, setSharing] = useState<InvitationCode | null>(null);
  const [bulkSharing, setBulkSharing] = useState<InvitationCode[] | null>(null);
  /** `null`: no está eligiendo varias. */
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);

  if (codes.length === 0) {
    return <Notice>No tenés invitaciones para este evento.</Notice>;
  }

  const list = tab === 'pending' ? pending : shared;
  const choosing = tab === 'pending' && selected !== null;
  // Lo tildado que dejó de estar pendiente (se redistribuyó o usó) no cuenta.
  const chosen = pending.filter((code) => selected?.has(code.code));

  function toggle(code: InvitationCode, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(code.code);
      else next.delete(code.code);
      return next;
    });
  }

  return (
    <>
      <Segmented
        label='Filtrar invitaciones'
        value={tab}
        onChange={(value) => {
          setTab(value);
          setSelected(null);
          setVisible(PAGE_SIZE);
        }}
        options={[
          { value: 'pending', label: 'Sin compartir', count: pending.length },
          { value: 'shared', label: 'Compartidas', count: shared.length },
        ]}
      />

      {tab === 'pending' && pending.length > 1 && !choosing && (
        <button
          type='button'
          onClick={() => setSelected(new Set())}
          className={SECONDARY_BUTTON_CLASS}
        >
          Compartir varias juntas
        </button>
      )}

      {list.length === 0 ? (
        <Notice>
          {tab === 'pending'
            ? 'Ya compartiste todas tus invitaciones.'
            : 'Todavía no compartiste ninguna.'}
        </Notice>
      ) : (
        <ul
          aria-label='Invitaciones'
          className={cn(CARD_CLASS, 'ph-mask overflow-hidden')}
        >
          {list.slice(0, visible).map((code) => (
            <li
              key={code.code}
              className='flex min-w-0 items-center gap-2 border-t border-neutral-900/10 py-2 pr-2 pl-4 first:border-t-0'
            >
              {choosing ? (
                <label className='flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3'>
                  <Checkbox
                    className='border-neutral-900/40 data-[state=checked]:border-button data-[state=checked]:bg-button data-[state=checked]:text-on-accent'
                    checked={selected.has(code.code)}
                    onCheckedChange={(checked) =>
                      toggle(code, checked === true)
                    }
                  />
                  <CodeText code={code} />
                </label>
              ) : (
                <CodeText code={code} />
              )}
              {!choosing && code.usedBy === null && (
                <>
                  <button
                    type='button'
                    onClick={() => setSharing(code)}
                    className={cn(SECONDARY_BUTTON_CLASS, 'shrink-0 px-3')}
                  >
                    {code.shared ? 'Reenviar' : 'Compartir'}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={`Más opciones de #${code.shortId}`}
                      className={cn(ICON_BUTTON_CLASS, 'w-8 border-0')}
                    >
                      <EllipsisVertical
                        className='size-[18px]'
                        strokeWidth={1.5}
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align='end'>
                      <DropdownMenuItem
                        onSelect={() => setShared(code, !code.shared)}
                      >
                        {code.shared
                          ? 'Marcar como no compartida'
                          : 'Marcar como compartida'}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.length > visible && (
        <button
          type='button'
          onClick={() => setVisible((shown) => shown + PAGE_SIZE)}
          className={SECONDARY_BUTTON_CLASS}
        >
          Mostrar más
        </button>
      )}

      {choosing && (
        // Arriba de la barra del celular.
        <div
          className={cn(
            CARD_CLASS,
            'sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 flex gap-2 p-3 shadow-md md:bottom-3',
          )}
        >
          <button
            type='button'
            onClick={() => setSelected(null)}
            className={SECONDARY_BUTTON_CLASS}
          >
            Cancelar
          </button>
          <button
            type='button'
            disabled={chosen.length === 0}
            onClick={() =>
              chosen.length === 1
                ? setSharing(chosen[0])
                : setBulkSharing(chosen)
            }
            className={cn(PRIMARY_BUTTON_CLASS, 'flex-1')}
          >
            {chosen.length === 0
              ? 'Elegí cuáles'
              : `Compartir ${chosen.length}`}
          </button>
        </div>
      )}

      <ShareCodeDrawer
        code={sharing}
        eventName={event.name}
        eventSlug={event.slug}
        onClose={() => setSharing(null)}
        onSaveName={saveName}
        onShared={(code, copied) => {
          setShared(code, true, copied);
          setSelected(null);
        }}
      />
      <BulkShareDrawer
        codes={bulkSharing}
        eventName={event.name}
        eventSlug={event.slug}
        onClose={() => setBulkSharing(null)}
        onShared={(sent, name, copied) => {
          setSelected(null);
          shareMany(sent, name, copied);
        }}
      />
    </>
  );
}

function CodeText({ code }: { code: InvitationCode }) {
  const detail =
    code.usedBy !== null
      ? `La usó ${code.usedBy || 'alguien sin nombre'}`
      : code.shared
        ? 'Todavía no la usaron'
        : null;
  return (
    <span className='flex min-w-0 flex-1 flex-col gap-1'>
      <span className='truncate text-[15px] leading-5 font-medium'>
        #{code.shortId}
        {code.sharedWith && (
          <span className='font-normal text-neutral-600'>
            {' '}
            para {code.sharedWith}
          </span>
        )}
      </span>
      {detail && (
        <span className='truncate text-[13px] leading-4 text-neutral-600'>
          {detail}
        </span>
      )}
    </span>
  );
}
