import { and, asc, between, eq, inArray, sql, type SQL } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  emittedTicketScan,
  event,
  ticketGroup,
  ticketType,
  user,
} from '@/drizzle/schema';
import { notWithdrawn } from '@/server/services/withdrawal';

/**
 * Métricas de la noche: la única cuenta de entradas, ingresos y recaudado que
 * leen todas las pantallas (organizador, admin de la productora, /control y
 * Pluto). Lo que cambia entre ellas es el alcance, no la definición.
 *
 * - **Entrada de la noche**: la de una compra pagada o gratis, o una reserva a
 *   cobrar en el lugar. Las de los organizadores van aparte. Las reservas sin
 *   pagar (por cualquier otro medio, o un checkout sin terminar) tampoco
 *   cuentan: se informan aparte como `unpaid`.
 * - **Ingresó**: la entrada está escaneada y su primer escaneo cae dentro del
 *   horario de la noche (de 6 horas antes de que empiece a 6 horas después de
 *   que termine). Un escaneo fuera de ese horario es una prueba: la entrada ya
 *   no está pendiente, pero no suma como ingreso (`scannedOutsideWindow`).
 *   Así `entered + scannedOutsideWindow + pending = valid`.
 * - **Hora de ingreso**: el primer escaneo de la entrada. Con multiescaneo,
 *   los reingresos no cuentan de nuevo.
 * - **Recaudado**: el total de las compras pagadas, sin las arrepentidas. Es
 *   lo que se cobró en cada compra, no el precio actual del tipo de entrada.
 *
 * Si las fechas del evento no sirven para armar el horario, se usa uno de
 * repuesto y se avisa en `entryWindow.fallback`:
 * - sin fin, o con un fin que no es posterior al inicio: la noche dura
 *   DEFAULT_EVENT_HOURS desde que empieza;
 * - sin inicio: empieza DEFAULT_EVENT_HOURS antes del fin;
 * - sin ninguna de las dos: no hay horario y cuenta cualquier escaneo.
 */
export const ENTRY_WINDOW_HOURS_BEFORE_START = 6;
export const ENTRY_WINDOW_HOURS_AFTER_END = 6;
/** Lo que dura una noche cuando falta una de sus fechas o el fin no sirve. */
export const DEFAULT_EVENT_HOURS = 12;
/** Tope de cada consulta, salvo que quien llama pida otro. */
const DEFAULT_STATEMENT_TIMEOUT_MS = 10_000;

/**
 * - `all`: todas las entradas del evento (admin, /control, Pluto).
 * - `invitedBy`: sólo las compras e invitaciones de esos usuarios (el
 *   organizador ve las suyas; el jefe, las de su equipo).
 */
export type NightMetricsScope =
  | { kind: 'all' }
  | { kind: 'invitedBy'; userIds: string[] };

export type NightMetricsOptions = {
  /**
   * Con `false` no se busca el nombre de cada organizador y `byOrganizer`
   * vuelve vacío (Pluto no lo recibe; los totales de un rango no lo usan).
   */
  byOrganizer?: boolean;
  /** Con `false` no se arma la curva por minuto y vuelve vacía. */
  entriesPerMinute?: boolean;
  /** Tope de cada consulta en la base, en milisegundos. */
  statementTimeoutMs?: number;
};

export type NightMetricsCount = { valid: number; entered: number };

/**
 * - `noEnd`: el evento no tiene fin.
 * - `endBeforeStart`: el fin no es posterior al inicio.
 * - `noStart`: el evento no tiene inicio.
 * - `noDates`: no tiene ninguna de las dos.
 */
export type EntryWindowFallback =
  | 'noEnd'
  | 'endBeforeStart'
  | 'noStart'
  | 'noDates';

export type NightMetrics = {
  event: {
    id: string;
    slug: string;
    name: string;
    startingDate: string | null;
    endingDate: string | null;
    inviteCondition: 'TRADITIONAL' | 'INVITATION' | 'SIMPLE';
  };
  /** Hora de la base cuando se calcularon. */
  asOf: string;
  /**
   * El horario en que un escaneo cuenta como ingreso. `null` en un extremo:
   * sin límite (sólo pasa con un evento sin fechas).
   */
  entryWindow: {
    from: string | null;
    to: string | null;
    /** Por qué no sale de las fechas cargadas; `null` si salió de ellas. */
    fallback: EntryWindowFallback | null;
  };
  tickets: {
    valid: number;
    /** Entradas de compras con precio (pagas o a cobrar en el lugar). */
    sold: number;
    entered: number;
    pending: number;
    scannedOutsideWindow: number;
  };
  organizers: NightMetricsCount;
  /**
   * Entradas de reservas sin pagar, por medio de pago. `checkout` es una
   * compra que no llegó a elegir medio; `other`, un medio sin balde propio.
   */
  unpaid: {
    mercadoPago: number;
    transfer: number;
    checkout: number;
    other: number;
  };
  raised: number;
  firstEntryAt: string | null;
  lastEntryAt: string | null;
  byTicketType: (NightMetricsCount & {
    id: string;
    name: string;
    category: 'FREE' | 'PAID' | 'TABLE';
  })[];
  /** Por quien vendió o invitó; `id: null` es la venta sin organizador. */
  byOrganizer: (NightMetricsCount & { id: string | null; name: string })[];
  /** Por el género cargado en cada entrada, de mayor a menor. */
  byGender: (NightMetricsCount & { gender: string })[];
  /** Ingresos por minuto (sólo los minutos con ingresos), en orden. */
  entriesPerMinute: { minute: string; entries: number }[];
};

type TicketKind = 'valid' | 'organizer' | 'unpaid';
type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];

const ticketKind = sql<TicketKind>`case
  when ${ticketGroup.isOrganizerGroup} then 'organizer'
  when ${ticketGroup.status} <> 'BOOKED' or ${ticketGroup.paymentMethod} = 'ON_SITE' then 'valid'
  else 'unpaid'
end`;

/**
 * Si el grupo es de entradas de la noche (ni de organizadores ni una reserva
 * sin pagar). Para las pantallas que cuentan otra cosa, como la hora de la
 * compra, con el mismo criterio.
 */
export const isNightTicketGroup = sql`(${ticketKind}) = 'valid'`;

const hours = (value: number) => sql`make_interval(hours => ${value})`;

const endIsUsable = sql`(${event.endingDate} is not null and (${event.startingDate} is null or ${event.endingDate} > ${event.startingDate}))`;
const nightStart = sql`coalesce(${event.startingDate}, ${event.endingDate} - ${hours(DEFAULT_EVENT_HOURS)})`;
const nightEnd = sql`case when ${endIsUsable} then ${event.endingDate} else ${event.startingDate} + ${hours(DEFAULT_EVENT_HOURS)} end`;
const windowStart = sql<
  string | null
>`(${nightStart}) - ${hours(ENTRY_WINDOW_HOURS_BEFORE_START)}`;
const windowEnd = sql<
  string | null
>`(${nightEnd}) + ${hours(ENTRY_WINDOW_HOURS_AFTER_END)}`;
const windowFallback = sql<EntryWindowFallback | null>`case
  when ${event.startingDate} is null and ${event.endingDate} is null then 'noDates'
  when ${event.startingDate} is null then 'noStart'
  when ${event.endingDate} is null then 'noEnd'
  when ${event.endingDate} <= ${event.startingDate} then 'endBeforeStart'
end`;

function scopeCondition(scope: NightMetricsScope): SQL | undefined {
  if (scope.kind === 'all') return undefined;
  if (scope.userIds.length === 0) return sql`false`;
  return inArray(ticketGroup.invitedById, scope.userIds);
}

function toIso(value: string | Date | null | undefined) {
  return value == null ? null : new Date(value).toISOString();
}

function emptyCount(): NightMetricsCount {
  return { valid: 0, entered: 0 };
}

function emptyTotals() {
  return {
    tickets: {
      valid: 0,
      sold: 0,
      entered: 0,
      pending: 0,
      scannedOutsideWindow: 0,
    },
    organizers: emptyCount(),
    unpaid: { mercadoPago: 0, transfer: 0, checkout: 0, other: 0 },
    raised: 0,
  };
}

/**
 * Métricas de varias noches de una misma base, en pocas consultas (no una por
 * evento). Devuelve sólo los eventos que existen, en el orden pedido.
 *
 * Las consultas van en una transacción de sólo lectura: todas ven la misma
 * foto de la base y cada una tiene un tope (`statementTimeoutMs`).
 */
export async function getNightMetrics(
  db: Db,
  eventIds: string[],
  scope: NightMetricsScope = { kind: 'all' },
  options: NightMetricsOptions = {},
): Promise<NightMetrics[]> {
  const ids = [...new Set(eventIds)];
  if (ids.length === 0) return [];

  const timeoutMs = Math.max(
    1,
    Math.round(options.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS),
  );
  return db.transaction(
    async (tx) => {
      await tx.execute(
        sql`select set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`,
      );
      return computeNightMetrics(tx, ids, scope, options);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

async function computeNightMetrics(
  tx: DbTx,
  ids: string[],
  scope: NightMetricsScope,
  options: NightMetricsOptions,
): Promise<NightMetrics[]> {
  const events = await tx
    .select({
      id: event.id,
      slug: event.slug,
      name: event.name,
      startingDate: event.startingDate,
      endingDate: event.endingDate,
      inviteCondition: event.inviteCondition,
      windowStart: windowStart.as('window_start'),
      windowEnd: windowEnd.as('window_end'),
      windowFallback: windowFallback.as('window_fallback'),
      asOf: sql<string>`now()`,
    })
    .from(event)
    .where(and(inArray(event.id, ids), eq(event.isDeleted, false)));
  if (events.length === 0) return [];

  const foundIds = events.map((row) => row.id);
  const scopeFilter = scopeCondition(scope);

  const ticketTypes = await tx
    .select({
      id: ticketType.id,
      eventId: ticketType.eventId,
      name: ticketType.name,
      category: ticketType.category,
      sortOrder: ticketType.sortOrder,
    })
    .from(ticketType)
    .where(inArray(ticketType.eventId, foundIds));

  // El primer escaneo de cada entrada, una sola vez por consulta (antes era
  // una subconsulta por entrada, repetida en cada lugar que la usaba).
  const firstScan = tx
    .select({
      ticketId: emittedTicketScan.emittedTicketId,
      firstAt: sql<string>`min(${emittedTicketScan.scannedAt})`.as('first_at'),
    })
    .from(emittedTicketScan)
    .innerJoin(
      emittedTicket,
      eq(emittedTicket.id, emittedTicketScan.emittedTicketId),
    )
    .where(inArray(emittedTicket.eventId, foundIds))
    .groupBy(emittedTicketScan.emittedTicketId)
    .as('first_scan');

  // Sin historial de escaneos (entradas viejas) vale la hora guardada en la entrada.
  const entryAt = sql<
    string | null
  >`case when ${emittedTicket.scanned} then coalesce(${firstScan.firstAt}, ${emittedTicket.scannedAt}) end`;

  const nightTicket = tx
    .select({
      eventId: emittedTicket.eventId,
      ticketTypeId: emittedTicket.ticketTypeId,
      invitedById: ticketGroup.invitedById,
      groupStatus: ticketGroup.status,
      paymentMethod: ticketGroup.paymentMethod,
      gender: emittedTicket.gender,
      kind: ticketKind.as('kind'),
      entryAt: entryAt.as('entry_at'),
      windowStart: windowStart.as('window_start'),
      windowEnd: windowEnd.as('window_end'),
    })
    .from(emittedTicket)
    .innerJoin(ticketGroup, eq(ticketGroup.id, emittedTicket.ticketGroupId))
    .innerJoin(event, eq(event.id, emittedTicket.eventId))
    .leftJoin(firstScan, eq(firstScan.ticketId, emittedTicket.id))
    .where(and(inArray(emittedTicket.eventId, foundIds), scopeFilter))
    .as('night_ticket');

  const inWindow = sql`(${nightTicket.entryAt} is not null
    and (${nightTicket.windowStart} is null or ${nightTicket.entryAt} >= ${nightTicket.windowStart})
    and (${nightTicket.windowEnd} is null or ${nightTicket.entryAt} <= ${nightTicket.windowEnd}))`;

  const groups = await tx
    .select({
      eventId: nightTicket.eventId,
      ticketTypeId: nightTicket.ticketTypeId,
      invitedById: nightTicket.invitedById,
      groupStatus: nightTicket.groupStatus,
      paymentMethod: nightTicket.paymentMethod,
      gender: nightTicket.gender,
      kind: nightTicket.kind,
      tickets: sql<number>`count(*)::int`,
      scanned: sql<number>`count(${nightTicket.entryAt})::int`,
      entered: sql<number>`(count(*) filter (where ${inWindow}))::int`,
      firstEntryAt: sql<
        string | null
      >`min(${nightTicket.entryAt}) filter (where ${inWindow})`,
      lastEntryAt: sql<
        string | null
      >`max(${nightTicket.entryAt}) filter (where ${inWindow})`,
    })
    .from(nightTicket)
    .groupBy(
      nightTicket.eventId,
      nightTicket.ticketTypeId,
      nightTicket.invitedById,
      nightTicket.groupStatus,
      nightTicket.paymentMethod,
      nightTicket.gender,
      nightTicket.kind,
    );

  const minute = sql<string>`date_trunc('minute', ${nightTicket.entryAt})`;
  const curve =
    options.entriesPerMinute === false
      ? []
      : await tx
          .select({
            eventId: nightTicket.eventId,
            minute,
            entries: sql<number>`count(*)::int`,
          })
          .from(nightTicket)
          .where(and(eq(nightTicket.kind, 'valid'), inWindow))
          .groupBy(nightTicket.eventId, minute)
          .orderBy(minute);

  const raisedRows = await tx
    .select({
      eventId: ticketGroup.eventId,
      raised: sql<string>`coalesce(sum(${ticketGroup.totalAmount}), 0)`,
    })
    .from(ticketGroup)
    .where(
      and(
        inArray(ticketGroup.eventId, foundIds),
        eq(ticketGroup.status, 'PAID'),
        eq(ticketGroup.isOrganizerGroup, false),
        notWithdrawn,
        scopeFilter,
      ),
    )
    .groupBy(ticketGroup.eventId);

  const withOrganizers = options.byOrganizer !== false;
  const organizerIds = withOrganizers
    ? [
        ...new Set(
          groups
            .filter((row) => row.kind === 'valid' && row.invitedById)
            .map((row) => row.invitedById!),
        ),
      ]
    : [];
  const organizerNames = new Map(
    organizerIds.length === 0
      ? []
      : (
          await tx
            .select({ id: user.id, fullName: user.fullName })
            .from(user)
            .where(inArray(user.id, organizerIds))
        ).map((row) => [row.id, row.fullName]),
  );

  const byEvent = new Map<string, NightMetrics>();
  for (const row of events) {
    byEvent.set(row.id, {
      event: {
        id: row.id,
        slug: row.slug,
        name: row.name,
        startingDate: toIso(row.startingDate),
        endingDate: toIso(row.endingDate),
        inviteCondition: row.inviteCondition,
      },
      asOf: toIso(row.asOf)!,
      entryWindow: {
        from: toIso(row.windowStart),
        to: toIso(row.windowEnd),
        fallback: row.windowFallback,
      },
      ...emptyTotals(),
      firstEntryAt: null,
      lastEntryAt: null,
      byTicketType: [],
      byOrganizer: [],
      byGender: [],
      entriesPerMinute: [],
    });
  }

  const typesByEvent = new Map<string, typeof ticketTypes>();
  for (const type of ticketTypes) {
    const list = typesByEvent.get(type.eventId) ?? [];
    list.push(type);
    typesByEvent.set(type.eventId, list);
  }
  const typeCounts = new Map<string, NightMetricsCount>();
  const organizerCounts = new Map<
    string,
    Map<string | null, NightMetricsCount>
  >();
  const genderCounts = new Map<string, Map<string, NightMetricsCount>>();

  const add = <Key>(
    counts: Map<Key, NightMetricsCount>,
    key: Key,
    row: { tickets: number; entered: number },
  ) => {
    const count = counts.get(key) ?? emptyCount();
    count.valid += row.tickets;
    count.entered += row.entered;
    counts.set(key, count);
  };
  const forEvent = <Key>(
    counts: Map<string, Map<Key, NightMetricsCount>>,
    eventId: string,
  ) => {
    const map = counts.get(eventId) ?? new Map<Key, NightMetricsCount>();
    counts.set(eventId, map);
    return map;
  };

  for (const row of groups) {
    const metrics = byEvent.get(row.eventId);
    if (!metrics) continue;

    if (row.kind === 'organizer') {
      metrics.organizers.valid += row.tickets;
      metrics.organizers.entered += row.entered;
      continue;
    }

    if (row.kind === 'unpaid') {
      if (row.paymentMethod === 'MERCADO_PAGO') {
        metrics.unpaid.mercadoPago += row.tickets;
      } else if (row.paymentMethod === 'TRANSFER') {
        metrics.unpaid.transfer += row.tickets;
      } else if (row.paymentMethod === null) {
        metrics.unpaid.checkout += row.tickets;
      } else {
        metrics.unpaid.other += row.tickets;
      }
      continue;
    }

    metrics.tickets.valid += row.tickets;
    if (row.groupStatus !== 'FREE') metrics.tickets.sold += row.tickets;
    metrics.tickets.entered += row.entered;
    metrics.tickets.scannedOutsideWindow += row.scanned - row.entered;
    metrics.tickets.pending += row.tickets - row.scanned;
    metrics.firstEntryAt = earliest(metrics.firstEntryAt, row.firstEntryAt);
    metrics.lastEntryAt = latest(metrics.lastEntryAt, row.lastEntryAt);

    add(typeCounts, row.ticketTypeId, row);
    add(forEvent(organizerCounts, row.eventId), row.invitedById, row);
    add(forEvent(genderCounts, row.eventId), row.gender, row);
  }

  for (const metrics of byEvent.values()) {
    metrics.byTicketType = (typesByEvent.get(metrics.event.id) ?? [])
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((type) => ({
        id: type.id,
        name: type.name,
        category: type.category,
        ...(typeCounts.get(type.id) ?? emptyCount()),
      }))
      // El tipo "Organizador" y los que no tienen entradas no suman nada.
      .filter((type) => type.valid > 0);

    if (withOrganizers) {
      metrics.byOrganizer = [
        ...(organizerCounts.get(metrics.event.id) ?? new Map()).entries(),
      ]
        .map(([id, count]) => ({
          id,
          name: id
            ? (organizerNames.get(id) ?? 'Organizador eliminado')
            : 'Sin organizador',
          ...count,
        }))
        .sort((a, b) => b.valid - a.valid || a.name.localeCompare(b.name));
    }

    metrics.byGender = sortedByGender(genderCounts.get(metrics.event.id));
  }

  for (const row of curve) {
    byEvent.get(row.eventId)?.entriesPerMinute.push({
      minute: toIso(row.minute)!,
      entries: row.entries,
    });
  }

  for (const row of raisedRows) {
    const metrics = byEvent.get(row.eventId);
    if (metrics) metrics.raised = Number(row.raised);
  }

  return ids.flatMap((id) => byEvent.get(id) ?? []);
}

function sortedByGender(counts: Map<string, NightMetricsCount> | undefined) {
  return [...(counts ?? new Map<string, NightMetricsCount>()).entries()]
    .map(([gender, count]) => ({ gender, ...count }))
    .sort((a, b) => b.valid - a.valid || a.gender.localeCompare(b.gender));
}

/**
 * Las noches de un rango de fechas: las que empiezan entre `from` y `to`, sin
 * las borradas. Así arman sus rangos todas las pantallas de estadísticas.
 */
export async function getNightsBetween(
  db: Db,
  { from, to }: { from: Date; to: Date },
) {
  return db
    .select({ id: event.id, locationId: event.locationId })
    .from(event)
    .where(
      and(
        eq(event.isDeleted, false),
        between(event.startingDate, from.toISOString(), to.toISOString()),
      ),
    )
    .orderBy(asc(event.startingDate));
}

export type NightMetricsTotals = ReturnType<typeof emptyTotals> & {
  byGender: NightMetrics['byGender'];
};

/**
 * Las métricas de varias noches sumadas, para las pantallas que muestran un
 * rango de fechas o un lugar: cada noche cuenta con su propio horario.
 */
export function sumNightMetrics(list: NightMetrics[]): NightMetricsTotals {
  const totals = emptyTotals();
  const genders = new Map<string, NightMetricsCount>();
  for (const metrics of list) {
    for (const key of Object.keys(totals.tickets) as Array<
      keyof typeof totals.tickets
    >) {
      totals.tickets[key] += metrics.tickets[key];
    }
    totals.organizers.valid += metrics.organizers.valid;
    totals.organizers.entered += metrics.organizers.entered;
    for (const key of Object.keys(totals.unpaid) as Array<
      keyof typeof totals.unpaid
    >) {
      totals.unpaid[key] += metrics.unpaid[key];
    }
    totals.raised += metrics.raised;
    for (const { gender, valid, entered } of metrics.byGender) {
      const count = genders.get(gender) ?? emptyCount();
      count.valid += valid;
      count.entered += entered;
      genders.set(gender, count);
    }
  }
  return { ...totals, byGender: sortedByGender(genders) };
}

/** Qué parte de las entradas de la noche ingresó, de 0 a 100. */
export function attendanceRate({ valid, entered }: NightMetricsCount) {
  return valid > 0 ? (entered / valid) * 100 : 0;
}

function earliest(current: string | null, candidate: string | null) {
  const value = toIso(candidate);
  if (!value) return current;
  return !current || value < current ? value : current;
}

function latest(current: string | null, candidate: string | null) {
  const value = toIso(candidate);
  if (!value) return current;
  return !current || value > current ? value : current;
}
