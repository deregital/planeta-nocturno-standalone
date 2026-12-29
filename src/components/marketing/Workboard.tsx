'use client';

import {
  DndContext,
  DragOverlay,
  type DragStartEvent,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { Columns3, MessageSquareText, Tags, Trash2, X } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AssigneeSelect } from '@/components/marketing/AssigneeSelect';
import {
  ContactCard,
  type Board,
  type BoardContact,
} from '@/components/marketing/ContactCard';
import { ContactDialog } from '@/components/marketing/ContactDialog';
import { GroupChips } from '@/components/marketing/GroupChips';
import { GroupsDialog } from '@/components/marketing/GroupsDialog';
import { STAGE_COLOR_CLASSES } from '@/components/marketing/stage-colors';
import { StagesDialog } from '@/components/marketing/StagesDialog';
import { StageSelect } from '@/components/marketing/StageSelect';
import { WhatsappMessageDialog } from '@/components/marketing/WhatsappMessageDialog';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  BOARD_REFRESH_DELAY_MS,
  CARDS_PER_STAGE,
  MAX_CARDS_PER_STAGE,
  moveContactsInBoard,
  NO_ASSIGNEE,
  WORKBOARD_NAME,
} from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

const ALL = 'all';
const NO_IDS: readonly string[] = [];
const MOVE_TOAST_ID = 'workboard-move';
const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('es-AR')} ${count === 1 ? one : many}`;

function StageColumn({
  stage,
  visibleOnMobile,
  dropDisabled,
  loaded,
  canUpdate,
  allSelected,
  selecting,
  onSelectAll,
  onLoadMore,
  loadingMore,
  children,
}: {
  stage: Board['stages'][number];
  visibleOnMobile: boolean;
  dropDisabled: boolean;
  loaded: number;
  canUpdate: boolean;
  allSelected: boolean;
  selecting: boolean;
  onSelectAll: (selected: boolean) => void;
  onLoadMore: (() => void) | null;
  loadingMore: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    disabled: dropDisabled,
  });

  return (
    <section
      ref={setNodeRef}
      aria-label={stage.name}
      className={cn(
        'border-stroke/40 bg-accent-ultra-light/40 min-w-0 flex-col overflow-hidden rounded-md border transition-colors md:flex md:max-h-[calc(100dvh-14rem)] md:min-h-72 md:min-w-64 md:flex-1',
        visibleOnMobile ? 'flex' : 'hidden',
        isOver && 'border-accent bg-accent/10 ring-accent ring-2 ring-inset',
      )}
    >
      <header className='flex h-10 min-w-0 shrink-0 items-center gap-2 px-3'>
        {canUpdate && stage.count > 0 && (
          <Checkbox
            checked={allSelected}
            disabled={selecting}
            onCheckedChange={(value) => onSelectAll(value === true)}
            aria-label={`Elegir a todos los de ${stage.name}`}
            className='relative before:absolute before:-inset-3 before:content-[""]'
          />
        )}
        <span
          className={cn(
            'size-2 shrink-0 rounded-full',
            STAGE_COLOR_CLASSES[stage.color].dot,
          )}
        />
        <h2 className='text-accent min-w-0 flex-1 truncate text-sm font-bold'>
          {stage.name}
        </h2>
        <span className='text-accent text-sm tabular-nums'>
          {stage.count.toLocaleString('es-AR')}
        </span>
      </header>
      <div className='ph-mask flex min-h-0 flex-1 flex-col gap-1.5 p-1.5 pt-0.5 md:overflow-y-auto'>
        {children}
        {loaded === 0 && (
          <p className='text-muted-foreground py-6 text-center text-sm'>
            Nadie en esta etapa
          </p>
        )}
        {onLoadMore && (
          <Button variant='ghost' onClick={onLoadMore} loading={loadingMore}>
            Ver más
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * Sólo bien contra el borde: con lo que trae dnd-kit (20%), el tablero se corría
 * al apuntar a la última columna visible y la tarjeta caía en la de al lado.
 */
const EDGE_SCROLL = { threshold: { x: 0.05, y: 0.1 }, acceleration: 6 };

const DOCK_PREFIX = 'dock:';

/** Una etapa donde soltar en el celular, mientras se arrastra. */
function DockStage({
  stage,
  isCurrent,
}: {
  stage: Board['stages'][number];
  isCurrent: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${DOCK_PREFIX}${stage.id}`,
    disabled: isCurrent,
  });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'border-stroke/40 text-accent flex min-h-12 min-w-0 items-center justify-center gap-1.5 rounded-md border bg-white px-2 text-sm font-medium transition-colors',
        isCurrent && 'opacity-40',
        isOver && 'border-accent bg-accent text-on-accent',
      )}
    >
      <span
        className={cn(
          'size-2 shrink-0 rounded-full',
          STAGE_COLOR_CLASSES[stage.color].dot,
        )}
      />
      <span className='min-w-0 truncate'>{stage.name}</span>
    </div>
  );
}

/** La tarjeta tapa la etapa que está debajo del dedo: su nombre va acá. */
function DockTitle({ stages }: { stages: Board['stages'] }) {
  const { over } = useDndContext();
  const target = stages.find(
    (stage) => `${DOCK_PREFIX}${stage.id}` === over?.id,
  );
  return (
    <p className='text-accent truncate text-center text-sm font-semibold'>
      {target ? `Pasar a ${target.name}` : 'Soltá en una etapa'}
    </p>
  );
}

/** "Ana Clara Pérez" → "Ana P.": en la tarjeta no entra más. */
function shortName(name: string) {
  const [first = '', ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]}.` : first;
}

export function Workboard({
  initialBoard,
  initialAssignee,
  initialWhatsappMessage,
}: {
  initialBoard: Board;
  /** El filtro con el que se trajo `initialBoard`. */
  initialAssignee: string | null;
  initialWhatsappMessage: string;
}) {
  const utils = trpc.useUtils();
  const canUpdate = useCan('marketing:update');
  const canConfigure = useCan('marketing:configure');
  const canSeeDatabase = useCan('database:read');

  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [assignee, setAssignee] = useState(initialAssignee);
  const [limit, setLimit] = useState(CARDS_PER_STAGE);
  const [mobileStageId, setMobileStageId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [openContactId, setOpenContactId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  /**
   * En el celular no se ven las otras columnas: al arrastrar aparecen las etapas
   * en la mitad de la pantalla donde no está el dedo.
   */
  const [dock, setDock] = useState<'top' | 'bottom' | null>(null);
  const [removingIds, setRemovingIds] = useState<readonly string[]>(NO_IDS);
  const [selectingStageId, setSelectingStageId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    'stages' | 'groups' | 'bulk-groups' | 'message' | null
  >(null);
  /** Lo que se prendió o apagó en "Agrupar", por si hay elegidos sin traer. */
  const [bulkGroups, setBulkGroups] = useState<Record<string, boolean>>({});

  const input = useMemo(
    () => ({ search, groupId, assignee, limit }),
    [search, groupId, assignee, limit],
  );
  const isDefaultInput =
    !search &&
    !groupId &&
    assignee === initialAssignee &&
    limit === CARDS_PER_STAGE;
  /** Movimientos que todavía no se guardaron. */
  const pendingMoves = useRef(0);
  /** Se movió algo y falta volver a pedir el tablero. */
  const movesUnrefreshed = useRef(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  const query = trpc.marketing.board.useQuery(input, {
    initialData: isDefaultInput ? initialBoard : undefined,
    placeholderData: (previous) => previous,
    // El tablero es de todo el equipo: que se vean los cambios de los demás.
    // Mientras se mueven tarjetas no: traería el tablero sin lo que falta guardar.
    refetchInterval: () => (movesUnrefreshed.current ? false : 60_000),
  });
  const board = query.data ?? initialBoard;
  const { data: whatsappMessage } = trpc.marketing.whatsappMessage.useQuery(
    undefined,
    { initialData: initialWhatsappMessage },
  );

  // Lo elegido puede dejar de verse con otro filtro: se empieza de nuevo.
  const clearSelection = () => setSelected(new Set());
  useEffect(() => {
    const next = searchText.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setLimit(CARDS_PER_STAGE);
      clearSelection();
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, search]);

  // En el celular el aviso de "Deshacer" tapaba la barra de elegidos.
  const hasSelection = selected.size > 0;
  useEffect(() => {
    if (hasSelection) toast.dismiss(MOVE_TOAST_ID);
  }, [hasSelection]);

  const changeGroup = (value: string | null) => {
    setGroupId(value);
    setLimit(CARDS_PER_STAGE);
    clearSelection();
  };

  const changeAssignee = (value: string | null) => {
    setAssignee(value);
    setLimit(CARDS_PER_STAGE);
    clearSelection();
  };

  const byStage = useMemo(() => {
    const map = new Map<string, BoardContact[]>();
    for (const contact of board.contacts) {
      const cards = map.get(contact.stageId);
      if (cards) cards.push(contact);
      else map.set(contact.stageId, [contact]);
    }
    return map;
  }, [board.contacts]);

  const mobileStage =
    board.stages.find((stage) => stage.id === mobileStageId) ?? board.stages[0];

  const refreshAfterChange = () => utils.marketing.board.invalidate();

  /**
   * Cada movimiento se guarda al instante, pero el tablero entero se vuelve a
   * pedir recién cuando la persona para: es lo pesado, y una respuesta vieja
   * devolvía por un instante las tarjetas ya movidas.
   */
  const refreshWhenIdle = () => {
    clearTimeout(refreshTimer.current);
    if (!movesUnrefreshed.current || pendingMoves.current > 0) return;
    refreshTimer.current = setTimeout(() => {
      movesUnrefreshed.current = false;
      void refreshAfterChange();
    }, BOARD_REFRESH_DELAY_MS);
  };

  const move = trpc.marketing.move.useMutation({
    // De a uno y en orden: dos movimientos de la misma tarjeta a la vez podían
    // llegar al revés y dejarla en la etapa equivocada.
    scope: { id: 'workboard-move' },
    onMutate: async ({ ids, stageId }) => {
      pendingMoves.current += 1;
      movesUnrefreshed.current = true;
      clearTimeout(refreshTimer.current);
      await utils.marketing.board.cancel();
      utils.marketing.board.setData(input, (current) =>
        current
          ? moveContactsInBoard(current, ids, stageId, new Date().toISOString())
          : current,
      );
    },
    onError: (error) => toast.error(error.message),
    onSettled: async () => {
      pendingMoves.current -= 1;
      if (pendingMoves.current > 0) return;
      // Con otro filtro, o al volver a la pantalla, no sirve lo que había.
      await utils.marketing.board.invalidate(undefined, {
        refetchType: 'none',
      });
      refreshWhenIdle();
    },
  });
  const remove = trpc.marketing.remove.useMutation({
    onSuccess: async ({ removed }) => {
      toast.success(
        `${plural(removed, 'contacto quitado', 'contactos quitados')} del tablero`,
      );
      setRemovingIds(NO_IDS);
      setOpenContactId(null);
      clearSelection();
      await refreshAfterChange();
    },
    onError: (error) => toast.error(error.message),
  });
  const setGroup = trpc.marketing.setGroup.useMutation({
    onError: (error) => toast.error(error.message),
    onSettled: refreshAfterChange,
  });

  const assign = trpc.marketing.assign.useMutation({
    onError: (error) => toast.error(error.message),
    onSettled: refreshAfterChange,
  });

  const assignTo = async (ids: string[], assigneeId: string | null) => {
    try {
      await assign.mutateAsync({ ids, assigneeId });
    } catch {
      return; // onError ya avisó
    }
    const name = board.members.find((member) => member.id === assigneeId)?.name;
    toast.success(
      name
        ? `${plural(ids.length, 'contacto a cargo', 'contactos a cargo')} de ${name}`
        : `${plural(ids.length, 'contacto', 'contactos')} sin responsable`,
    );
  };

  const moveTo = async (ids: string[], stageId: string) => {
    const stage = board.stages.find((item) => item.id === stageId);
    const moving = board.contacts.filter((contact) => ids.includes(contact.id));
    if (
      !stage ||
      (moving.length === ids.length &&
        moving.every((contact) => contact.stageId === stageId))
    ) {
      return;
    }
    const origins = new Set(moving.map((contact) => contact.stageId));
    const [origin] = origins;
    // Deshacer sólo si todos vienen de la misma etapa y se sabe cuál.
    const canUndo = moving.length === ids.length && origins.size === 1;

    try {
      await move.mutateAsync({ ids, stageId });
    } catch {
      return; // onError ya avisó
    }
    toast.success(
      ids.length === 1 && moving[0]
        ? `${moving[0].fullName} pasó a ${stage.name}`
        : `${plural(ids.length, 'contacto pasó', 'contactos pasaron')} a ${stage.name}`,
      {
        // Un solo aviso a la vez al mover varios seguidos.
        id: MOVE_TOAST_ID,
        action:
          canUndo && origin
            ? {
                label: 'Deshacer',
                onClick: () => move.mutate({ ids, stageId: origin }),
              }
            : undefined,
      },
    );
  };

  const selectStage = async (stageId: string, value: boolean) => {
    const cards = byStage.get(stageId) ?? [];
    const stage = board.stages.find((item) => item.id === stageId);
    let ids = cards.map((contact) => contact.id);
    // "Todos" incluye a los que todavía no se trajeron.
    if (stage && stage.count > cards.length) {
      setSelectingStageId(stageId);
      try {
        ids = await utils.marketing.stageContactIds.fetch(
          { stageId, search, groupId, assignee },
          { staleTime: 0 },
        );
      } catch {
        toast.error('No pudimos elegir a todos. Intentá de nuevo.');
        return;
      } finally {
        setSelectingStageId(null);
      }
    }
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Mantener apretado: si no, deslizar la lista movería la tarjeta.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
  );
  const startDrag = ({ active, activatorEvent }: DragStartEvent) => {
    setDraggedId(String(active.id));
    clearTimeout(refreshTimer.current);
    // El aviso del movimiento anterior tapaba las etapas.
    toast.dismiss(MOVE_TOAST_ID);
    if (window.matchMedia('(min-width: 768px)').matches) return;
    const point =
      'touches' in activatorEvent
        ? (activatorEvent as TouchEvent).touches[0]
        : (activatorEvent as MouseEvent);
    setDock((point?.clientY ?? 0) > window.innerHeight / 2 ? 'top' : 'bottom');
  };
  const endDrag = () => {
    setDraggedId(null);
    setDock(null);
    refreshWhenIdle();
  };
  const dragged = board.contacts.find((contact) => contact.id === draggedId);
  const draggedCount = draggedId && selected.has(draggedId) ? selected.size : 1;

  const selectedIds = [...selected];
  const selectedCards = board.contacts.filter((contact) =>
    selected.has(contact.id),
  );
  const bulkGroupIds = board.groups
    .filter(
      (group) =>
        bulkGroups[group.id] ??
        (selectedCards.length === selected.size &&
          selectedCards.every((contact) =>
            contact.groupIds.includes(group.id),
          )),
    )
    .map((group) => group.id);

  const memberNames = new Map(
    board.members.map((member) => [member.id, shortName(member.name)]),
  );
  const filtering = !!search || !!groupId || !!assignee;
  const found = board.stages.reduce((sum, stage) => sum + stage.count, 0);

  const cardProps = (contact: BoardContact) => ({
    contact,
    groups: board.groups,
    assigneeName: assignee
      ? undefined
      : (memberNames.get(contact.assigneeId ?? '') ?? 'Sin responsable'),
    whatsappMessage,
    canUpdate,
    selected: selected.has(contact.id),
    onSelect: (value: boolean) =>
      setSelected((current) => {
        const next = new Set(current);
        if (value) next.add(contact.id);
        else next.delete(contact.id);
        return next;
      }),
    onOpen: () => setOpenContactId(contact.id),
  });

  return (
    <div className='flex min-w-0 flex-col gap-4 py-4'>
      <div className='flex min-w-0 items-center justify-between gap-3 px-4'>
        <h1 className='text-accent min-w-0 text-2xl font-bold break-words sm:text-3xl'>
          {WORKBOARD_NAME}
        </h1>
        {/* En el celular van sólo los íconos: el lugar es para los contactos. */}
        <div className='flex shrink-0 gap-1.5 sm:gap-2 max-sm:[&>button]:px-2'>
          <Button
            variant='outline'
            aria-label='Mi mensaje de WhatsApp'
            onClick={() => setDialog('message')}
          >
            <MessageSquareText />{' '}
            <span className='hidden sm:inline'>Mi mensaje</span>
          </Button>
          {canUpdate && (
            <Button
              variant='outline'
              aria-label='Grupos'
              onClick={() => setDialog('groups')}
            >
              <Tags /> <span className='hidden sm:inline'>Grupos</span>
            </Button>
          )}
          {canConfigure && (
            <Button
              variant='outline'
              aria-label='Editar etapas'
              onClick={() => setDialog('stages')}
            >
              <Columns3 />{' '}
              <span className='hidden sm:inline'>Editar etapas</span>
            </Button>
          )}
        </div>
      </div>

      {board.total === 0 ? (
        <div className='mx-4 flex flex-col items-center gap-3 rounded-lg border-stroke border p-8 text-center'>
          <p className='text-accent-dark font-semibold'>
            Todavía no hay contactos en el tablero
          </p>
          <p className='text-muted-foreground max-w-md text-sm'>
            Elegí a las personas en la Base de Datos y mandalas acá para seguir
            a quién contactaste, quién respondió y qué dijo.
          </p>
          {canSeeDatabase && canUpdate && (
            <Button asChild>
              <Link href={'/admin/database' as Route}>
                Ir a la Base de Datos
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* En el celular, sin títulos: cada campo ya dice qué filtra. */}
          <div className='flex min-w-0 flex-wrap items-end gap-2 px-4 md:gap-4'>
            <div className='min-w-0 basis-full md:w-80 md:basis-auto'>
              <p className='text-accent hidden truncate text-sm md:block'>
                Filtrar por nombre, DNI, teléfono, mail o Instagram
              </p>
              <Input
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                aria-label='Buscar contactos'
                placeholder='Nombre, DNI, mail...'
              />
            </div>
            <div className='min-w-0 flex-1 md:w-48 md:flex-none'>
              <p className='text-accent hidden truncate text-sm md:block'>
                Filtrar por responsable
              </p>
              <Select
                value={assignee ?? ALL}
                onValueChange={(value) =>
                  changeAssignee(value === ALL ? null : value)
                }
              >
                <SelectTrigger
                  aria-label='Filtrar por responsable'
                  className='w-full min-w-0'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todo el equipo</SelectItem>
                  {board.members.map((member) => (
                    <SelectItem key={member.id} value={member.id}>
                      {member.isMe ? 'Mis contactos' : member.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NO_ASSIGNEE}>Sin responsable</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {board.groups.length > 0 && (
              <div className='min-w-0 flex-1 md:w-48 md:flex-none'>
                <p className='text-accent hidden truncate text-sm md:block'>
                  Filtrar por grupo
                </p>
                <Select
                  value={groupId ?? ALL}
                  onValueChange={(value) =>
                    changeGroup(value === ALL ? null : value)
                  }
                >
                  <SelectTrigger
                    aria-label='Filtrar por grupo'
                    className='w-full min-w-0'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos los grupos</SelectItem>
                    {board.groups.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {/* En el celular la cuenta ya está en cada etapa. */}
            <p
              className='text-accent hidden pb-2 text-sm md:block'
              aria-live='polite'
            >
              {filtering
                ? `${found.toLocaleString('es-AR')} de ${plural(board.total, 'contacto', 'contactos')}`
                : plural(board.total, 'contacto', 'contactos')}
            </p>
          </div>

          {/* En el celular se ve una etapa por vez. */}
          <div
            className='flex flex-wrap gap-1.5 px-4 md:hidden'
            role='group'
            aria-label='Etapas'
          >
            {board.stages.map((stage) => (
              <button
                key={stage.id}
                type='button'
                aria-pressed={stage.id === mobileStage?.id}
                onClick={() => setMobileStageId(stage.id)}
                className={cn(
                  'inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs',
                  stage.id === mobileStage?.id
                    ? 'border-accent bg-accent text-on-accent font-semibold'
                    : 'border-stroke text-accent bg-white',
                )}
              >
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    STAGE_COLOR_CLASSES[stage.color].dot,
                  )}
                />
                <span className='min-w-0 truncate'>{stage.name}</span>
                <span className='opacity-75'>
                  {stage.count.toLocaleString('es-AR')}
                </span>
              </button>
            ))}
          </div>

          {canUpdate && (
            <p className='text-accent/70 -my-2 px-4 text-xs md:hidden'>
              Mantené apretada una tarjeta para pasarla de etapa.
            </p>
          )}

          <DndContext
            // Id fijo: el que genera dnd-kit cambia entre servidor y navegador.
            id='workboard'
            sensors={sensors}
            collisionDetection={pointerWithin}
            // En el celular las etapas ya están a mano: que no se corra la página.
            autoScroll={dock === null && EDGE_SCROLL}
            onDragStart={startDrag}
            onDragCancel={endDrag}
            onDragEnd={({ active, over }) => {
              endDrag();
              if (!over) return;
              const id = String(active.id);
              // Arrastrar una de las elegidas las lleva a todas.
              void moveTo(
                selected.has(id) ? selectedIds : [id],
                String(over.id).replace(DOCK_PREFIX, ''),
              );
            }}
          >
            <div
              className={cn(
                'flex min-w-0 flex-col gap-3 px-4 pb-2 md:flex-row md:items-start md:overflow-x-auto',
                query.isPlaceholderData && 'opacity-60',
              )}
            >
              {board.stages.map((stage) => {
                const cards = byStage.get(stage.id) ?? [];
                return (
                  <StageColumn
                    key={stage.id}
                    stage={stage}
                    visibleOnMobile={stage.id === mobileStage?.id}
                    dropDisabled={dock !== null}
                    loaded={cards.length}
                    canUpdate={canUpdate}
                    allSelected={
                      cards.length > 0 &&
                      cards.every((contact) => selected.has(contact.id))
                    }
                    selecting={selectingStageId !== null}
                    onSelectAll={(value) => void selectStage(stage.id, value)}
                    onLoadMore={
                      stage.count > cards.length && limit < MAX_CARDS_PER_STAGE
                        ? () =>
                            setLimit((current) =>
                              Math.min(
                                current + CARDS_PER_STAGE,
                                MAX_CARDS_PER_STAGE,
                              ),
                            )
                        : null
                    }
                    loadingMore={query.isPlaceholderData}
                  >
                    {cards.map((contact) => (
                      <ContactCard key={contact.id} {...cardProps(contact)} />
                    ))}
                  </StageColumn>
                );
              })}
            </div>
            {dock && (
              <div
                role='group'
                aria-label='Soltar en una etapa'
                className={cn(
                  'border-stroke fixed inset-x-0 z-40 flex flex-col gap-2 bg-white p-3 shadow-xl',
                  dock === 'top' ? 'top-0 border-b' : 'bottom-0 border-t',
                )}
              >
                <DockTitle stages={board.stages} />
                <div
                  className={cn(
                    'grid gap-2',
                    board.stages.length > 6 ? 'grid-cols-3' : 'grid-cols-2',
                  )}
                >
                  {board.stages.map((stage) => (
                    <DockStage
                      key={stage.id}
                      stage={stage}
                      isCurrent={stage.id === dragged?.stageId}
                    />
                  ))}
                </div>
              </div>
            )}
            <DragOverlay dropAnimation={null}>
              {dragged && (
                <div className='relative max-md:opacity-75'>
                  <ContactCard {...cardProps(dragged)} overlay />
                  {draggedCount > 1 && (
                    <span className='bg-accent text-on-accent absolute -top-2 -right-2 z-20 rounded-full px-2 py-0.5 text-sm font-bold'>
                      {draggedCount.toLocaleString('es-AR')}
                    </span>
                  )}
                </div>
              )}
            </DragOverlay>
          </DndContext>
        </>
      )}

      {hasSelection && (
        <div
          role='region'
          aria-label='Contactos elegidos'
          className='border-stroke sticky bottom-2 z-30 mx-4 flex min-w-0 flex-wrap items-center gap-2 rounded-md border bg-white p-2 shadow-lg'
        >
          <p className='text-accent-dark flex-1 text-sm font-semibold md:flex-none'>
            {plural(selected.size, 'elegido', 'elegidos')}
          </p>
          {/* En el celular, en su propio renglón y a medias. */}
          <div className='order-last flex min-w-0 basis-full gap-2 md:order-none md:basis-auto'>
            <StageSelect
              stages={board.stages}
              value=''
              label='Mover los elegidos a'
              placeholder='Mover a…'
              disabled={move.isPending}
              className='md:w-44'
              onChange={(stageId) => {
                const ids = selectedIds;
                clearSelection();
                void moveTo(ids, stageId);
              }}
            />
            <AssigneeSelect
              members={board.members}
              value={undefined}
              label='Responsable de los elegidos'
              placeholder='Asignar a…'
              disabled={assign.isPending}
              className='md:w-44'
              onChange={(assigneeId) => {
                const ids = selectedIds;
                clearSelection();
                void assignTo(ids, assigneeId);
              }}
            />
          </div>
          <Button
            variant='outline'
            aria-label='Agrupar'
            onClick={() => {
              setBulkGroups({});
              setDialog('bulk-groups');
            }}
          >
            <Tags /> <span className='hidden sm:inline'>Agrupar</span>
          </Button>
          <Button
            variant='destructiveGhost'
            aria-label='Quitar'
            onClick={() => setRemovingIds(selectedIds)}
          >
            <Trash2 /> <span className='hidden sm:inline'>Quitar</span>
          </Button>
          <Button
            variant='ghost'
            size='icon'
            onClick={clearSelection}
            aria-label='Dejar de elegir'
          >
            <X />
          </Button>
        </div>
      )}

      <ContactDialog
        contactId={openContactId}
        board={board}
        whatsappMessage={whatsappMessage}
        onClose={() => setOpenContactId(null)}
        onMove={moveTo}
        onAssign={assignTo}
        onRemove={setRemovingIds}
        onSetGroup={async (ids, group, assigned) => {
          await setGroup
            .mutateAsync({ ids, groupId: group, assigned })
            .catch(() => {}); // onError ya avisó
        }}
      />

      <WhatsappMessageDialog
        open={dialog === 'message'}
        onOpenChange={(open) => !open && setDialog(null)}
        message={whatsappMessage}
      />
      <StagesDialog
        open={dialog === 'stages'}
        onOpenChange={(open) => !open && setDialog(null)}
        stages={board.stages}
      />
      <GroupsDialog
        open={dialog === 'groups'}
        onOpenChange={(open) => !open && setDialog(null)}
        groups={board.groups}
        onDeleted={(id) => id === groupId && changeGroup(null)}
      />
      <Dialog
        open={dialog === 'bulk-groups'}
        onOpenChange={(open) => !open && setDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Agrupar {plural(selected.size, 'contacto', 'contactos')}
            </DialogTitle>
            <DialogDescription>
              Tocá un grupo para sumarlos o sacarlos.
            </DialogDescription>
          </DialogHeader>
          <GroupChips
            groups={board.groups}
            selectedIds={bulkGroupIds}
            disabled={setGroup.isPending}
            onToggle={(id, assigned) =>
              setGroup.mutate(
                { ids: selectedIds, groupId: id, assigned },
                {
                  onSuccess: () =>
                    setBulkGroups((current) => ({
                      ...current,
                      [id]: assigned,
                    })),
                },
              )
            }
          />
          <DialogFooter>
            <Button onClick={() => setDialog(null)}>Listo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={removingIds.length > 0}
        onOpenChange={(open) =>
          !open && !remove.isPending && setRemovingIds(NO_IDS)
        }
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              ¿Quitar {plural(removingIds.length, 'contacto', 'contactos')} del
              tablero?
            </DialogTitle>
            <DialogDescription>
              Se borran sus notas y su historial. Siguen en la Base de Datos y
              sus tickets no cambian.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant='ghost'
              disabled={remove.isPending}
              onClick={() => setRemovingIds(NO_IDS)}
            >
              Cancelar
            </Button>
            <Button
              variant='destructive'
              loading={remove.isPending}
              onClick={() => remove.mutate({ ids: [...removingIds] })}
            >
              Quitar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
