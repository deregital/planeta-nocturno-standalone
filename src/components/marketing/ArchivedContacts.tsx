'use client';

import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { ArchiveRestore } from 'lucide-react';
import { type Route } from 'next';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import GoBack from '@/components/common/GoBack';
import { BoardFilters } from '@/components/marketing/BoardFilters';
import { ContactDialog } from '@/components/marketing/ContactDialog';
import { RemoveContactsDialog } from '@/components/marketing/RemoveContactsDialog';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Button } from '@/components/ui/button';
import { plural, WORKBOARD_PATH } from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type ArchivedPage = RouterOutputs['marketing']['archived'];

/** Archivados: se busca y se filtra en el servidor, y se traen de a tandas. */
export function ArchivedContacts({
  initialPage,
  initialOptions,
  whatsappMessage,
}: {
  initialPage: ArchivedPage;
  initialOptions: RouterOutputs['marketing']['options'];
  whatsappMessage: string;
}) {
  const utils = trpc.useUtils();
  const canUpdate = useCan('marketing:update');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [openContactId, setOpenContactId] = useState<string | null>(null);
  const [removingIds, setRemovingIds] = useState<readonly string[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const { data: options } = trpc.marketing.options.useQuery(undefined, {
    initialData: initialOptions,
  });
  const filtering = !!search || !!groupId || !!assignee;
  const query = trpc.marketing.archived.useInfiniteQuery(
    { search, groupId, assignee },
    {
      getNextPageParam: (page) => page.nextCursor,
      initialData: filtering
        ? undefined
        : { pages: [initialPage], pageParams: [null] },
      placeholderData: (previous) => previous,
    },
  );
  const pages = query.data?.pages;
  const contacts = useMemo(
    () => pages?.flatMap((page) => page.contacts) ?? [],
    [pages],
  );
  const total = pages?.[0]?.total ?? 0;

  const restore = trpc.marketing.restore.useMutation({
    onSuccess: async (_, { ids }) => {
      const contact = contacts.find((item) => item.id === ids[0]);
      const stage = options.stages.find((item) => item.id === contact?.stageId);
      toast.success(
        contact && stage
          ? `${contact.fullName} volvió a ${stage.name}`
          : 'El contacto volvió al tablero',
      );
      await Promise.all([
        utils.marketing.archived.invalidate(),
        utils.marketing.board.invalidate(),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  const stageNames = new Map(
    options.stages.map((stage) => [stage.id, stage.name]),
  );
  const memberNames = new Map(
    options.members.map((member) => [member.id, member.name]),
  );

  return (
    <div className='flex min-w-0 flex-col gap-4 py-4'>
      <div className='flex min-w-0 items-center gap-1 px-4'>
        <GoBack
          route={WORKBOARD_PATH as Route}
          className='-ml-3 shrink-0 p-1'
          aria-label='Volver al tablero'
        />
        <h1 className='text-accent min-w-0 text-2xl font-bold break-words sm:text-3xl'>
          Archivados
        </h1>
      </div>

      <BoardFilters
        searchText={searchText}
        onSearchTextChange={setSearchText}
        assignee={assignee}
        onAssigneeChange={setAssignee}
        groupId={groupId}
        onGroupChange={setGroupId}
        members={options.members}
        groups={options.groups}
      >
        <p className='text-accent text-sm md:pb-2' aria-live='polite'>
          {plural(total, 'archivado', 'archivados')}
        </p>
      </BoardFilters>

      <div className='flex min-w-0 flex-col gap-3 px-4'>
        {contacts.length === 0 && !query.isFetching && (
          <p className='border-stroke text-muted-foreground rounded-lg border p-8 text-center text-sm'>
            {filtering
              ? 'No hay archivados con ese filtro.'
              : 'Todavía no hay nadie archivado. Archivá a quien ya no estés siguiendo: sale del tablero y conserva sus notas.'}
          </p>
        )}
        {contacts.length > 0 && (
          <ul
            aria-label='Contactos archivados'
            className={cn(
              'ph-mask border-stroke/40 divide-stroke/40 min-w-0 divide-y rounded-md border bg-white',
              query.isPlaceholderData && 'opacity-60',
            )}
          >
            {contacts.map((contact) => (
              <li
                key={contact.id}
                className='hover:bg-accent-ultra-light relative flex min-w-0 items-center gap-2 px-3 py-2 transition-colors'
              >
                <div className='min-w-0 flex-1 md:flex md:items-center md:gap-4'>
                  {/* El ::after estira el botón a todo el renglón. */}
                  <button
                    type='button'
                    onClick={() => setOpenContactId(contact.id)}
                    className='block w-full cursor-pointer truncate text-left text-sm font-medium after:absolute after:inset-0 after:content-[""] md:w-64 md:shrink-0'
                  >
                    {contact.fullName}
                  </button>
                  {/* La fecha puede cambiar con la zona horaria del servidor. */}
                  <p
                    className='text-accent/70 min-w-0 truncate text-xs md:text-sm'
                    suppressHydrationWarning
                  >
                    {[
                      format(new Date(contact.archivedAt), 'd MMM yyyy', {
                        locale: es,
                      }),
                      stageNames.get(contact.stageId),
                      memberNames.get(contact.assigneeId ?? ''),
                      contact.lastNote,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {canUpdate && (
                  <Button
                    variant='ghost'
                    size='sm'
                    className='relative z-10 shrink-0'
                    aria-label={`Devolver a ${contact.fullName} al tablero`}
                    loading={
                      restore.isPending &&
                      restore.variables.ids.includes(contact.id)
                    }
                    disabled={restore.isPending}
                    onClick={() => restore.mutate({ ids: [contact.id] })}
                  >
                    <ArchiveRestore />{' '}
                    <span className='hidden sm:inline'>Devolver</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {query.error && (
          <p className='text-center text-sm text-red-600'>
            {query.error.message}
          </p>
        )}
        {query.hasNextPage && !query.isPlaceholderData && (
          <Button
            variant='ghost'
            className='self-center'
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            Ver más
          </Button>
        )}
      </div>

      <ContactDialog
        contactId={openContactId}
        board={options}
        whatsappMessage={whatsappMessage}
        onClose={() => setOpenContactId(null)}
        onRestore={async (ids) => {
          await restore.mutateAsync({ ids }).catch(() => {}); // onError ya avisó
          setOpenContactId(null);
        }}
        onRemove={setRemovingIds}
      />
      <RemoveContactsDialog
        ids={removingIds}
        onClose={() => setRemovingIds([])}
        onRemoved={() => {
          setRemovingIds([]);
          setOpenContactId(null);
        }}
      />
    </div>
  );
}
