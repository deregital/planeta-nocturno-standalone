'use client';

import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ExternalLink,
  Loader2,
  Trash2,
} from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import BuyerLinks from '@/components/database/BuyerLinks';
import { AssigneeSelect } from '@/components/marketing/AssigneeSelect';
import { GroupChips } from '@/components/marketing/GroupChips';
import { StageSelect } from '@/components/marketing/StageSelect';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  fillWhatsappMessage,
  NOTE_MAX_LENGTH,
} from '@/lib/marketing/workboard';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type Contact = NonNullable<RouterOutputs['marketing']['contact']>;

const formatMoment = (value: string) =>
  format(new Date(value), "d MMM yyyy, HH:mm 'hs'", { locale: es });

function NoteForm({ contactId }: { contactId: string }) {
  const utils = trpc.useUtils();
  const [note, setNote] = useState('');
  const addNote = trpc.marketing.addNote.useMutation({
    onSuccess: async () => {
      setNote('');
      await Promise.all([
        utils.marketing.contact.invalidate(contactId),
        utils.marketing.board.invalidate(),
        utils.marketing.archived.invalidate(),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <form
      className='flex min-w-0 flex-col gap-2'
      onSubmit={(event) => {
        event.preventDefault();
        if (note.trim()) addNote.mutate({ contactId, note });
      }}
    >
      <Textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        aria-label='Nota nueva'
        placeholder='Quién es, de dónde sale, qué respondió…'
        maxLength={NOTE_MAX_LENGTH}
        className='min-h-16'
      />
      <Button
        type='submit'
        className='self-end'
        loading={addNote.isPending}
        disabled={!note.trim()}
      >
        Guardar nota
      </Button>
    </form>
  );
}

function Activity({
  contact,
  canUpdate,
}: {
  contact: Contact;
  canUpdate: boolean;
}) {
  const utils = trpc.useUtils();
  const deleteNote = trpc.marketing.deleteNote.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.marketing.contact.invalidate(contact.id),
        utils.marketing.board.invalidate(),
        utils.marketing.archived.invalidate(),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <ul className='flex min-w-0 flex-col gap-3'>
      {contact.activity.map((item) => (
        <li
          key={item.id}
          className='border-stroke/60 min-w-0 border-l-2 pl-3 text-sm'
        >
          {item.kind === 'note' && (
            <div className='flex min-w-0 items-start justify-between gap-2'>
              <p className='min-w-0 break-words whitespace-pre-wrap'>
                {item.note}
              </p>
              {canUpdate && item.isMine && (
                <Button
                  variant='destructiveGhost'
                  size='icon'
                  aria-label='Borrar nota'
                  loading={
                    deleteNote.isPending && deleteNote.variables === item.id
                  }
                  onClick={() => deleteNote.mutate(item.id)}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          )}
          {item.kind === 'moved' && (
            <p className='flex min-w-0 flex-wrap items-center gap-1'>
              <span className='min-w-0 break-words'>{item.fromStage}</span>
              <ArrowRight className='size-3.5 shrink-0' aria-label='pasó a' />
              <strong className='min-w-0 break-words'>{item.toStage}</strong>
            </p>
          )}
          {item.kind === 'assigned' && (
            <p className='break-words'>
              {item.note ? (
                <>
                  Responsable: <strong>{item.note}</strong>
                </>
              ) : (
                'Quedó sin responsable'
              )}
            </p>
          )}
          {item.kind === 'archived' && <p>Se archivó</p>}
          {item.kind === 'restored' && (
            <p className='break-words'>
              Volvió al tablero en <strong>{item.toStage}</strong>
            </p>
          )}
          {item.kind === 'added' && (
            <p className='break-words'>
              Entró al tablero en <strong>{item.toStage}</strong>
            </p>
          )}
          <p className='text-xs break-words text-gray-500'>
            {item.authorName ? `${item.authorName} · ` : ''}
            {formatMoment(item.createdAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function ContactDialog({
  contactId,
  board,
  whatsappMessage,
  onClose,
  onMove,
  onAssign,
  onArchive,
  onRestore,
  onRemove,
  onSetGroup,
}: {
  contactId: string | null;
  board: RouterOutputs['marketing']['options'];
  whatsappMessage: string;
  onClose: () => void;
  /** Estos cuatro, sólo desde el tablero: un archivado no se mueve. */
  onMove?: (ids: string[], stageId: string) => Promise<void>;
  onAssign?: (ids: string[], assigneeId: string | null) => Promise<void>;
  onArchive?: (ids: string[]) => Promise<void>;
  onRestore: (ids: string[]) => Promise<void>;
  onRemove: (ids: string[]) => void;
  onSetGroup?: (
    ids: string[],
    groupId: string,
    assigned: boolean,
  ) => Promise<void>;
}) {
  const utils = trpc.useUtils();
  const canUpdate = useCan('marketing:update');
  const canSeeDatabase = useCan('database:read');
  const { data: contact, isLoading } = trpc.marketing.contact.useQuery(
    contactId ?? '',
    { enabled: contactId !== null },
  );
  const [busy, setBusy] = useState(false);

  // Archivado se lee y se le dejan notas; para trabajarlo, vuelve al tablero.
  const canWork = canUpdate && !contact?.archivedAt;

  const run = async (work: () => Promise<void> | undefined) => {
    if (!contactId) return;
    setBusy(true);
    try {
      await work();
    } finally {
      await utils.marketing.contact.invalidate(contactId);
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={contactId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className='sm:max-w-xl'>
        <DialogHeader className='pr-6 text-left'>
          <DialogTitle className='text-xl leading-tight break-words'>
            {contact?.fullName ?? 'Contacto'}
          </DialogTitle>
          <DialogDescription className='break-words'>
            {contact
              ? `DNI ${contact.dni} · ${contact.mail}`
              : isLoading
                ? 'Cargando…'
                : 'Este contacto ya no existe.'}
          </DialogDescription>
        </DialogHeader>

        {isLoading && <Loader2 className='mx-auto size-6 animate-spin' />}

        {contact && (
          <div className='ph-mask flex min-w-0 flex-col gap-5'>
            <div className='flex flex-wrap items-center gap-3'>
              <BuyerLinks
                className='ml-0'
                phoneNumber={contact.phoneNumber.replace(/\D/g, '')}
                instagram={contact.instagram?.trim().replace(/^@/, '')}
                mail={contact.mail}
                whatsappText={fillWhatsappMessage(
                  whatsappMessage,
                  contact.fullName,
                )}
              />
              {canSeeDatabase && (
                <Link
                  href={
                    `/admin/database/${encodeURIComponent(contact.dni)}` as Route
                  }
                  className='text-accent inline-flex items-center gap-1 text-sm underline'
                >
                  Ver ficha completa <ExternalLink className='size-3.5' />
                </Link>
              )}
            </div>

            {contact.archivedAt && (
              <div className='bg-accent-ultra-light flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md p-3'>
                <p className='text-accent min-w-0 text-sm'>
                  Archivado el {formatMoment(contact.archivedAt)}
                </p>
                {canUpdate && (
                  <Button
                    variant='outline'
                    size='sm'
                    loading={busy}
                    onClick={() => void run(() => onRestore([contact.id]))}
                  >
                    <ArchiveRestore /> Devolver al tablero
                  </Button>
                )}
              </div>
            )}

            <section className='flex min-w-0 flex-col gap-2'>
              <h3 className='text-accent-dark font-semibold'>Etapa</h3>
              <StageSelect
                stages={board.stages}
                value={contact.stageId}
                label='Etapa del contacto'
                disabled={!canWork || busy}
                onChange={(stageId) =>
                  void run(() => onMove?.([contact.id], stageId))
                }
              />
            </section>

            <section className='flex min-w-0 flex-col gap-2'>
              <h3 className='text-accent-dark font-semibold'>Responsable</h3>
              <AssigneeSelect
                members={board.members}
                value={contact.assigneeId}
                label='Responsable del contacto'
                disabled={!canWork || busy}
                onChange={(assigneeId) =>
                  void run(() => onAssign?.([contact.id], assigneeId))
                }
              />
            </section>

            <section className='flex min-w-0 flex-col gap-2'>
              <h3 className='text-accent-dark font-semibold'>Grupos</h3>
              {canWork ? (
                <GroupChips
                  groups={board.groups}
                  selectedIds={contact.groupIds}
                  disabled={busy}
                  onToggle={(groupId, assigned) =>
                    void run(() =>
                      onSetGroup?.([contact.id], groupId, assigned),
                    )
                  }
                />
              ) : (
                <p className='text-sm break-words'>
                  {board.groups
                    .filter((group) => contact.groupIds.includes(group.id))
                    .map((group) => group.name)
                    .join(', ') || 'Sin grupos'}
                </p>
              )}
            </section>

            <section className='flex min-w-0 flex-col gap-2'>
              <h3 className='text-accent-dark font-semibold'>De dónde sale</h3>
              {contact.events.length === 0 ? (
                <p className='text-sm text-gray-600'>
                  No tiene tickets de ningún evento.
                </p>
              ) : (
                <ul className='flex min-w-0 flex-col gap-1 text-sm'>
                  {contact.events.map((item) => (
                    <li key={item.eventId} className='min-w-0 break-words'>
                      {item.eventName}
                      {item.startingDate && (
                        <span className='text-gray-500'>
                          {' '}
                          ·{' '}
                          {format(new Date(item.startingDate), 'd MMM yyyy', {
                            locale: es,
                          })}
                        </span>
                      )}
                      {item.invitedBy && (
                        <Badge variant='outline' className='ml-2 max-w-full'>
                          <span className='truncate'>Por {item.invitedBy}</span>
                        </Badge>
                      )}
                    </li>
                  ))}
                  {contact.eventCount > contact.events.length && (
                    <li className='text-gray-500'>
                      y {contact.eventCount - contact.events.length} más
                    </li>
                  )}
                </ul>
              )}
            </section>

            <section className='flex min-w-0 flex-col gap-3'>
              <h3 className='text-accent-dark font-semibold'>
                Notas e historial
              </h3>
              {canUpdate && <NoteForm contactId={contact.id} />}
              <Activity contact={contact} canUpdate={canUpdate} />
            </section>

            {canUpdate && (
              <div className='flex flex-wrap gap-2'>
                {canWork && (
                  <Button
                    variant='outline'
                    onClick={() => void onArchive?.([contact.id])}
                  >
                    <Archive /> Archivar
                  </Button>
                )}
                <Button
                  variant='destructiveGhost'
                  onClick={() => onRemove([contact.id])}
                >
                  <Trash2 /> Eliminar
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
