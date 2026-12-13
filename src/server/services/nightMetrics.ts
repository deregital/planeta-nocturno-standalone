import {
  and,
  asc,
  between,
  eq,
  inArray,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  emittedTicketScan,
  event,
  type paymentMethod,
  ticketGroup,
  ticketType,
  user,
} from '@/drizzle/schema';
import { tryDateOnlyToLocalDate } from '@/lib/date-only';
import {
  addDays,
  DEFAULT_EVENT_HOURS,
  ENTRY_CURVE_STEP_MINUTES,
  ENTRY_WINDOW_HOURS_AFTER_END,
  ENTRY_WINDOW_HOURS_BEFORE_START,
  MAX_EVENT_HOURS,
  NIGHT_DAY_CUTOFF_HOURS,
  NIGHT_TIME_ZONE,
  type NightBaseline,
  nightKeyOf,
  nightKeyStart,
  nightSchedule,
  type NightStatus,
  nightStatus,
  percentOf,
  type RangeAttendance,
  rangeAttendance,
  rangeFooter,
} from '@/lib/night-stats';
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
 *   que termine, con el fin recortado a 24 horas del inicio). Un escaneo
 *   fuera de ese horario es una prueba: la entrada ya no está pendiente, pero
 *   no suma como ingreso (`scannedOutsideWindow`).
 *   Así `entered + scannedOutsideWindow + pending = valid`.
 * - **Hora de ingreso**: el primer escaneo de la entrada. Con multiescaneo,
 *   los reingresos no cuentan de nuevo.
 * - **Recaudado**: el total de las compras pagadas, sin las arrepentidas. Es
 *   lo que se cobró en cada compra, no el precio actual del tipo de entrada.
 * - **Recaudado por tipo** (`byTicketType[].raised`): el total de cada compra
 *   se reparte entre sus entradas según el precio ACTUAL de cada tipo (o en
 *   partes iguales, si son gratis), porque el precio al que se compró cada
 *   entrada no se guarda: si un tipo cambió de precio, el reparto es una
 *   aproximación. Se redondea a centavos por el mayor resto, así que los
 *   tipos más `raisedUnallocated` (compras pagadas que ya no tienen entradas)
 *   dan exactamente `raised`.
 * - **Fecha** (`nightKey`): el día en Argentina en que empieza, cortando a
 *   las 06:00 (ver NIGHT_DAY_CUTOFF_HOURS en '@/lib/night-stats'). Los
 *   eventos con la misma fecha se muestran juntos.
 * - **Estado** (`status`): `upcoming`, `live`, `after` o `closed` (ver
 *   nightStatus en '@/lib/night-stats'), con el mismo fin recortado.
 * - **Porcentajes**: enteros, con percentOf (171 de 600 es 29 %).
 *
 * Si las fechas del evento no sirven para armar el horario, se usa uno de
 * repuesto y se avisa en `entryWindow.fallback`:
 * - sin fin, o con un fin que no es posterior al inicio: la noche dura
 *   DEFAULT_EVENT_HOURS desde que empieza;
 * - sin inicio: empieza DEFAULT_EVENT_HOURS antes del fin;
 * - sin ninguna de las dos: no hay horario y cuenta cualquier escaneo.
 * Un fin a más de MAX_EVENT_HOURS del inicio se recorta y se avisa en
 * `entryWindow.endCapped`.
 */
export {
  DEFAULT_EVENT_HOURS,
  ENTRY_CURVE_STEP_MINUTES,
  ENTRY_WINDOW_HOURS_AFTER_END,
  ENTRY_WINDOW_HOURS_BEFORE_START,
  MAX_EVENT_HOURS,
  NIGHT_DAY_CUTOFF_HOURS,
  type NightBaseline,
  nightKeyOf,
  nightKeyStart,
  nightSchedule,
  type NightStatus,
  nightStatus,
  percentOf,
  type RangeAttendance,
  rangeAttendance,
  rangeFooter,
};
/** Tope de cada consulta, salvo que quien llama pida otro. */
const DEFAULT_STATEMENT_TIMEOUT_MS = 10_000;

/**
 * - `all`: todas las entradas del evento (admin, /control, Pluto).
 * - `invitedBy`: sólo las compras e invitaciones de esos usuarios (el
 *   organizador ve las suyas; el jefe, las de su equipo).
 */
export type NightMetricsScope =
  { kind: 'all' } | { kind: 'invitedBy'; userIds: string[] };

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
  'noEnd' | 'endBeforeStart' | 'noStart' | 'noDates';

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
  /** La fecha del evento (YYYY-MM-DD, ver nightKeyOf); `null` sin fechas. */
  nightKey: string | null;
  /** En qué está el evento a `asOf` (ver nightStatus). */
  status: NightStatus;
  /**
   * El horario en que un escaneo cuenta como ingreso. `null` en un extremo:
   * sin límite (sólo pasa con un evento sin fechas).
   */
  entryWindow: {
    from: string | null;
    to: string | null;
    /** Por qué no sale de las fechas cargadas; `null` si salió de ellas. */
    fallback: EntryWindowFallback | null;
    /** Si el fin cargado estaba a más de 24 horas del inicio y se recortó. */
    endCapped: boolean;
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
  /**
   * Lo cobrado en compras pagadas que ya no tienen entradas: no es de ningún
   * tipo. `byTicketType[].raised` más esto da `raised`.
   */
  raisedUnallocated: number;
  firstEntryAt: string | null;
  lastEntryAt: string | null;
  byTicketType: (NightMetricsCount & {
    id: string;
    name: string;
    category: 'FREE' | 'PAID' | 'TABLE';
    /** Lo cobrado repartido a este tipo (ver "Recaudado por tipo" arriba). */
    raised: number;
    /** Entradas de este tipo en compras pagadas. */
    paidTickets: number;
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
export type PaymentMethod = (typeof paymentMethod.enumValues)[number];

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

// La misma cuenta que nightSchedule (en '@/lib/night-stats'), en la base.
const endIsUsable = sql`(${event.endingDate} is not null and (${event.startingDate} is null or ${event.endingDate} > ${event.startingDate}))`;
const nightStart = sql`coalesce(${event.startingDate}, ${event.endingDate} - ${hours(DEFAULT_EVENT_HOURS)})`;
const nightEnd = sql`case when ${endIsUsable} then least(${event.endingDate}, (${nightStart}) + ${hours(MAX_EVENT_HOURS)}) else ${event.startingDate} + ${hours(DEFAULT_EVENT_HOURS)} end`;
const endCapped = sql<boolean>`coalesce(${endIsUsable} and ${event.endingDate} > (${nightStart}) + ${hours(MAX_EVENT_HOURS)}, false)`;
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

/**
 * Cada entrada de esos eventos con lo que hace falta para contarla: de qué
 * clase es (`kind`), cuándo ingresó (`entryAt`, su primer escaneo) y el
 * horario de su noche. Todas las cuentas del módulo salen de acá.
 */
function nightTicketQuery(
  tx: DbTx,
  eventIds: string[],
  scopeFilter: SQL | undefined,
  alias = 'night_ticket',
) {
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
    .where(inArray(emittedTicket.eventId, eventIds))
    .groupBy(emittedTicketScan.emittedTicketId)
    .as(`${alias}_first_scan`);

  // Sin historial de escaneos (entradas viejas) vale la hora guardada en la entrada.
  const entryAt = sql<
    string | null
  >`case when ${emittedTicket.scanned} then coalesce(${firstScan.firstAt}, ${emittedTicket.scannedAt}) end`;

  return tx
    .select({
      eventId: emittedTicket.eventId,
      ticketTypeId: emittedTicket.ticketTypeId,
      ticketGroupId: emittedTicket.ticketGroupId,
      invitedById: ticketGroup.invitedById,
      groupStatus: ticketGroup.status,
      paymentMethod: ticketGroup.paymentMethod,
      gender: emittedTicket.gender,
      birthDate: emittedTicket.birthDate,
      dni: emittedTicket.dni,
      createdAt: emittedTicket.createdAt,
      kind: ticketKind.as('kind'),
      entryAt: entryAt.as('entry_at'),
      nightStart: sql<string | null>`${nightStart}`.as('night_start'),
      windowStart: windowStart.as('window_start'),
      windowEnd: windowEnd.as('window_end'),
    })
    .from(emittedTicket)
    .innerJoin(ticketGroup, eq(ticketGroup.id, emittedTicket.ticketGroupId))
    .innerJoin(event, eq(event.id, emittedTicket.eventId))
    .leftJoin(firstScan, eq(firstScan.ticketId, emittedTicket.id))
    .where(and(inArray(emittedTicket.eventId, eventIds), scopeFilter))
    .as(alias);
}

type NightTicket = ReturnType<typeof nightTicketQuery>;

/** Ingresó: el primer escaneo cae dentro del horario de su noche. */
function enteredInWindow(ticket: NightTicket) {
  return sql`(${ticket.entryAt} is not null
    and (${ticket.windowStart} is null or ${ticket.entryAt} >= ${ticket.windowStart})
    and (${ticket.windowEnd} is null or ${ticket.entryAt} <= ${ticket.windowEnd}))`;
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
    raisedUnallocated: 0,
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

  return readOnly(db, options.statementTimeoutMs, (tx) =>
    computeNightMetrics(tx, ids, scope, options),
  );
}

/**
 * Una transacción de sólo lectura: todas sus consultas ven la misma foto de
 * la base y cada una tiene un tope.
 */
function readOnly<T>(
  db: Db,
  statementTimeoutMs: number | undefined,
  run: (tx: DbTx) => Promise<T>,
) {
  const timeoutMs = Math.max(
    1,
    Math.round(statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS),
  );
  return db.transaction(
    async (tx) => {
      await tx.execute(
        sql`select set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`,
      );
      return run(tx);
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
      endCapped: endCapped.as('end_capped'),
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

  const nightTicket = nightTicketQuery(tx, foundIds, scopeFilter);
  const inWindow = enteredInWindow(nightTicket);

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

  const paidGroup = paidGroupCondition(foundIds, scopeFilter);
  const raisedRows = await tx
    .select({
      eventId: ticketGroup.eventId,
      raised: sql<string>`coalesce(sum(${ticketGroup.totalAmount}), 0)`,
    })
    .from(ticketGroup)
    .where(paidGroup)
    .groupBy(ticketGroup.eventId);
  // Cada compra pagada con sus entradas por tipo, para repartir lo cobrado.
  const paidByType = await tx
    .select({
      eventId: ticketGroup.eventId,
      groupId: ticketGroup.id,
      total: ticketGroup.totalAmount,
      typeId: emittedTicket.ticketTypeId,
      tickets: sql<number>`count(*)::int`,
      price: sql<number | null>`max(${ticketType.price})`,
    })
    .from(ticketGroup)
    .innerJoin(emittedTicket, eq(emittedTicket.ticketGroupId, ticketGroup.id))
    .innerJoin(ticketType, eq(ticketType.id, emittedTicket.ticketTypeId))
    .where(paidGroup)
    .groupBy(
      ticketGroup.eventId,
      ticketGroup.id,
      ticketGroup.totalAmount,
      emittedTicket.ticketTypeId,
    );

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
    const dates = {
      startingDate: toIso(row.startingDate),
      endingDate: toIso(row.endingDate),
    };
    const asOf = toIso(row.asOf)!;
    const { start } = nightSchedule(dates);
    byEvent.set(row.id, {
      event: {
        id: row.id,
        slug: row.slug,
        name: row.name,
        ...dates,
        inviteCondition: row.inviteCondition,
      },
      asOf,
      nightKey: start ? nightKeyOf(start) : null,
      status: nightStatus(dates, asOf),
      entryWindow: {
        from: toIso(row.windowStart),
        to: toIso(row.windowEnd),
        fallback: row.windowFallback,
        endCapped: row.endCapped,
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

  for (const row of raisedRows) {
    const metrics = byEvent.get(row.eventId);
    if (metrics) metrics.raised = Number(row.raised);
  }
  const paidByEvent = new Map<string, typeof paidByType>();
  for (const row of paidByType) {
    const list = paidByEvent.get(row.eventId) ?? [];
    list.push(row);
    paidByEvent.set(row.eventId, list);
  }

  for (const metrics of byEvent.values()) {
    const split = splitRaised(
      paidByEvent.get(metrics.event.id) ?? [],
      metrics.raised,
    );
    metrics.raisedUnallocated = split.unallocated;
    metrics.byTicketType = (typesByEvent.get(metrics.event.id) ?? [])
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((type) => ({
        id: type.id,
        name: type.name,
        category: type.category,
        ...(typeCounts.get(type.id) ?? emptyCount()),
        raised: split.byType.get(type.id)?.raised ?? 0,
        paidTickets: split.byType.get(type.id)?.paidTickets ?? 0,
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

  return ids.flatMap((id) => byEvent.get(id) ?? []);
}

/** Las compras pagadas que suman a lo cobrado: sin organizadores ni arrepentidas. */
function paidGroupCondition(eventIds: string[], scopeFilter: SQL | undefined) {
  return and(
    inArray(ticketGroup.eventId, eventIds),
    eq(ticketGroup.status, 'PAID'),
    eq(ticketGroup.isOrganizerGroup, false),
    notWithdrawn,
    scopeFilter,
  );
}

/**
 * Reparte lo cobrado entre los tipos de entrada: el total de cada compra se
 * divide entre sus entradas según el precio actual de cada tipo (en partes
 * iguales si son todas gratis). Todo en centavos, redondeado por el mayor
 * resto, así que los tipos más `unallocated` (lo de compras sin entradas) dan
 * exactamente `raised`.
 */
export function splitRaised(
  rows: {
    groupId: string;
    total: string | number;
    typeId: string;
    tickets: number;
    price: number | null;
  }[],
  raised: number,
) {
  const byGroup = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byGroup.get(row.groupId) ?? [];
    list.push(row);
    byGroup.set(row.groupId, list);
  }

  const exactCents = new Map<string, number>();
  const paidTickets = new Map<string, number>();
  let allocatedCents = 0;
  for (const list of byGroup.values()) {
    const totalCents = Math.round(Number(list[0].total) * 100);
    allocatedCents += totalCents;
    const weights = list.map(
      (row) => row.tickets * Math.max(row.price ?? 0, 0),
    );
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const ticketSum = list.reduce((sum, row) => sum + row.tickets, 0);
    list.forEach((row, index) => {
      const share =
        weightSum > 0 ? weights[index] / weightSum : row.tickets / ticketSum;
      exactCents.set(
        row.typeId,
        (exactCents.get(row.typeId) ?? 0) + totalCents * share,
      );
      paidTickets.set(
        row.typeId,
        (paidTickets.get(row.typeId) ?? 0) + row.tickets,
      );
    });
  }

  // El mayor resto: cada tipo se lleva sus centavos enteros y los que faltan
  // para llegar al total van, de a uno, a los de mayor parte decimal.
  const parts = [...exactCents.entries()].map(([typeId, value]) => ({
    typeId,
    cents: Math.floor(value),
    rest: value - Math.floor(value),
  }));
  let left = allocatedCents - parts.reduce((sum, part) => sum + part.cents, 0);
  for (const part of [...parts].sort(
    (a, b) => b.rest - a.rest || a.typeId.localeCompare(b.typeId),
  )) {
    if (left <= 0) break;
    part.cents += 1;
    left -= 1;
  }

  return {
    byType: new Map(
      parts.map((part) => [
        part.typeId,
        {
          raised: part.cents / 100,
          paidTickets: paidTickets.get(part.typeId)!,
        },
      ]),
    ),
    unallocated: (Math.round(raised * 100) - allocatedCents) / 100,
  };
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
    totals.raisedUnallocated += metrics.raisedUnallocated;
    for (const { gender, valid, entered } of metrics.byGender) {
      const count = genders.get(gender) ?? emptyCount();
      count.valid += valid;
      count.entered += entered;
      genders.set(gender, count);
    }
  }
  return { ...totals, byGender: sortedByGender(genders) };
}

/**
 * Qué parte de las entradas de la noche ingresó, de 0 a 100, entero y
 * redondeado como en todas las pantallas (ver percentOf).
 */
export function attendanceRate({ valid, entered }: NightMetricsCount) {
  return percentOf(entered, valid);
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

// ── Informe de la noche y noches anteriores ──────────────────────────────────
//
// Lo que ve el admin de la productora en "Estadísticas": las mismas entradas,
// ingresos y recaudado de arriba, más cuándo se sacaron, quiénes entraron,
// cuánto se cobró por tipo y por día, y cómo viene la puerta contra las
// noches anteriores.

export { NIGHT_TIME_ZONE };
// La zona va literal: como parámetro, el GROUP BY no reconoce la misma expresión del SELECT.
const zone = sql.raw(`'${NIGHT_TIME_ZONE}'`);

/**
 * La fecha de un evento en la base: lo mismo que nightKeyOf (el día en
 * Argentina, cortando a las 06:00), para agrupar en SQL.
 */
const nightKeySql = (start: SQLWrapper) =>
  sql<
    string | null
  >`to_char(((${start}) at time zone ${zone}) - make_interval(hours => ${sql.raw(String(NIGHT_DAY_CUTOFF_HOURS))}), 'YYYY-MM-DD')`;

/**
 * Datos de una carga masiva: el mismo par (fecha de nacimiento, género) en 20
 * entradas o más de un mismo evento es un dato copiado, no el de cada
 * persona. Esas entradas van como "sin dato" en la edad y el género.
 */
export const BULK_LOAD_MIN_REPEATS = 20;
/** Edades que se toman como dato; fuera de este rango, "sin dato". */
const MIN_AGE = 5;
const MAX_AGE = 100;
/** Las fechas de comparación: cuántas como mucho… */
export const BASELINE_MAX_DATES = 6;
/** …con cuántos ingresos como mínimo (las más chicas son pruebas)… */
export const BASELINE_MIN_ENTERED = 20;
/** …y de cuántos días para atrás. */
export const BASELINE_LOOKBACK_DAYS = 180;

/**
 * Cuánto antes del inicio de su noche se sacó cada entrada (se compró, se
 * canjeó la invitación o se emitió), en días completos:
 * - `lastDay`: menos de 24 horas antes, o con la noche ya empezada;
 * - `days1to2`: de 1 a 2 días antes;
 * - `days3to7`: de 3 a 7 días antes;
 * - `moreThan7`: más de 7 días antes.
 */
export const ANTICIPATION_BUCKETS = [
  'lastDay',
  'days1to2',
  'days3to7',
  'moreThan7',
] as const;
export type AnticipationBucket = (typeof ANTICIPATION_BUCKETS)[number];

export type NightReport = {
  asOf: string;
  /** La fecha de los eventos (la del primero que empieza; ver nightKeyOf). */
  nightKey: string | null;
  /** El estado de los eventos juntos (ver nightStatus). */
  status: NightStatus;
  /** El inicio más temprano y el fin más tardío de los eventos. */
  startsAt: string | null;
  endsAt: string | null;
  /** Hasta cuándo un escaneo suma como ingreso. */
  countsUntil: string | null;
  /** Las métricas de cada evento, como las devuelve `getNightMetrics`. */
  events: NightMetrics[];
  totals: NightMetricsTotals & {
    firstEntryAt: string | null;
    lastEntryAt: string | null;
  };
  /**
   * Por tipo de entrada; los tipos con el mismo nombre en varios eventos van
   * juntos. `raised` es la suma de `byTicketType[].raised` de cada evento:
   * con `money.withoutTickets`, da exactamente `money.raised`.
   */
  byTicketType: (NightMetricsCount & {
    name: string;
    category: 'FREE' | 'PAID' | 'TABLE';
    raised: number;
    paidTickets: number;
  })[];
  byOrganizer: NightMetrics['byOrganizer'];
  entries: {
    /**
     * Ingresos por tramo de 15 minutos contados desde `startsAt` (o desde la
     * hora en punto del primer ingreso, si no hay inicio), sin huecos.
     */
    perStep: { at: string; offsetMinutes: number; entries: number }[];
    /** El tramo con más ingresos (el primero, si empatan). */
    peak: { at: string; entries: number } | null;
    /** El minuto en que ya había entrado el 25 %, la mitad y el 75 % de los que entraron. */
    quartiles: { p25: string; p50: string; p75: string } | null;
  };
  /** Si algún evento tiene entradas con precio (si no, no se muestra la plata). */
  hasPaidTickets: boolean;
  /**
   * Lo cobrado: el total de las compras pagadas, sin organizadores ni
   * arrepentidas (igual que `raised`). No descuenta comisiones del medio de
   * pago ni devoluciones, que no se guardan; sí incluye el cargo por servicio.
   * - `byDay`: por el día en que se acreditó el pago (o se creó la compra, si
   *   es anterior a la fecha de pago).
   * - Por tipo: ver "Recaudado por tipo" arriba (precio actual de cada tipo).
   *   `withoutTickets` es lo de compras pagadas que ya no tienen entradas
   *   (la suma de `raisedUnallocated`).
   * - `byMethod`: por el medio con que se cobró (Mercado Pago, PayPal...), de
   *   mayor a menor, sin los que suman $0; `method` null son compras viejas
   *   sin el dato. Suma exactamente `raised`.
   */
  money: {
    raised: number;
    purchases: number;
    paidTickets: number;
    withoutTickets: number;
    byDay: { day: string; raised: number; purchases: number }[];
    byMethod: {
      method: PaymentMethod | null;
      raised: number;
      purchases: number;
    }[];
  };
  /** Entradas de la noche por el día (en Argentina) en que se sacaron. */
  ticketsByDay: (NightMetricsCount & { day: string })[];
  anticipation: {
    buckets: (NightMetricsCount & { bucket: AnticipationBucket })[];
    /** Parte de `lastDay`: las que se sacaron con la noche empezada. */
    duringNight: NightMetricsCount;
  };
  /**
   * Edad (en años cumplidos el día de la noche) y género cargados en las
   * entradas de la noche. Las de una carga masiva van como "sin dato".
   */
  demographics: {
    /** `unknown`: sin dato o de una carga masiva. */
    byGender: (NightMetricsCount & { gender: string })[];
    byAge: (NightMetricsCount & { age: number })[];
    ageBands: (NightMetricsCount & { label: string })[];
    unknownAge: NightMetricsCount;
    bulkLoaded: NightMetricsCount;
  };
  /**
   * Personas distintas (por DNI, sin espacios, puntos ni guiones) que
   * ingresaron, y cuántas de ellas ya habían ingresado a un evento de una
   * fecha anterior de la productora (por nightKey: otra fecha, no la misma).
   */
  repeat: { people: number; returning: number };
};

export type NightReportOptions = Pick<
  NightMetricsOptions,
  'byOrganizer' | 'statementTimeoutMs'
>;

/**
 * El informe de una noche: uno o varios eventos sumados (los de una misma
 * noche, o uno solo). `null` si ninguno existe.
 */
export async function getNightReport(
  db: Db,
  eventIds: string[],
  scope: NightMetricsScope = { kind: 'all' },
  options: NightReportOptions = {},
): Promise<NightReport | null> {
  const ids = [...new Set(eventIds)];
  if (ids.length === 0) return null;
  return readOnly(db, options.statementTimeoutMs, (tx) =>
    computeNightReport(tx, ids, scope, options),
  );
}

const personOf = (dni: SQLWrapper) =>
  sql<string>`upper(translate(${dni}, ' .-/_', ''))`;
/** Un documento más corto no identifica a nadie (datos de prueba, "0"). */
const MIN_PERSON_LENGTH = 6;

async function computeNightReport(
  tx: DbTx,
  ids: string[],
  scope: NightMetricsScope,
  options: NightReportOptions,
): Promise<NightReport | null> {
  const nights = await computeNightMetrics(tx, ids, scope, {
    byOrganizer: options.byOrganizer,
    entriesPerMinute: true,
  });
  if (nights.length === 0) return null;

  const found = nights.map((night) => night.event.id);
  const scopeFilter = scopeCondition(scope);
  const ticket = nightTicketQuery(tx, found, scopeFilter);
  const entered = enteredInWindow(ticket);
  const count = sql<number>`count(*)::int`;
  const countEntered = sql<number>`(count(*) filter (where ${entered}))::int`;

  // Cuándo se sacó cada entrada: días antes del inicio de su noche y fecha.
  const hoursBefore = sql`extract(epoch from (${ticket.nightStart} - ${ticket.createdAt})) / 3600`;
  const bucket = sql<AnticipationBucket | null>`case
    when ${ticket.nightStart} is null then null
    when ${hoursBefore} < 24 then 'lastDay'
    when ${hoursBefore} < 72 then 'days1to2'
    when ${hoursBefore} < 192 then 'days3to7'
    else 'moreThan7'
  end`;
  const timing = await tx
    .select({
      bucket,
      duringNight: sql<boolean>`coalesce(${ticket.createdAt} >= ${ticket.nightStart}, false)`,
      day: sql<string>`to_char(${ticket.createdAt} at time zone ${zone}, 'YYYY-MM-DD')`,
      valid: count,
      entered: countEntered,
    })
    .from(ticket)
    .where(eq(ticket.kind, 'valid'))
    .groupBy(sql`1, 2, 3`);

  // Edad y género. La carga masiva se mide en todas las entradas del evento,
  // aunque quien mira vea sólo las suyas: es un dato del evento.
  const all = nightTicketQuery(tx, found, undefined, 'demo_ticket');
  const pairs = tx
    .select({
      eventId: all.eventId,
      invitedById: all.invitedById,
      gender: all.gender,
      birthDate: all.birthDate,
      nightDate: nightKeySql(all.nightStart).as('night_date'),
      entered: sql<boolean>`${enteredInWindow(all)}`.as('entered'),
      repeats:
        sql<number>`count(*) over (partition by ${all.eventId}, ${all.birthDate}, ${all.gender})`.as(
          'repeats',
        ),
    })
    .from(all)
    .where(eq(all.kind, 'valid'))
    .as('pairs');
  const demographicRows = await tx
    .select({
      gender: pairs.gender,
      birthDate: pairs.birthDate,
      nightDate: pairs.nightDate,
      repeats: pairs.repeats,
      valid: count,
      entered: sql<number>`(count(*) filter (where ${pairs.entered}))::int`,
    })
    .from(pairs)
    .where(
      scope.kind === 'all'
        ? undefined
        : scope.userIds.length === 0
          ? sql`false`
          : inArray(pairs.invitedById, scope.userIds),
    )
    .groupBy(pairs.gender, pairs.birthDate, pairs.nightDate, pairs.repeats);

  // Lo cobrado por día (por tipo ya viene en cada evento).
  const paidGroup = paidGroupCondition(found, scopeFilter);
  const moneyByDay = await tx
    .select({
      day: sql<string>`to_char(coalesce(${ticketGroup.paidAt}, ${ticketGroup.createdAt}) at time zone ${zone}, 'YYYY-MM-DD')`,
      raised: sql<string>`coalesce(sum(${ticketGroup.totalAmount}), 0)`,
      purchases: count,
    })
    .from(ticketGroup)
    .where(paidGroup)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  // Y por el medio con que se cobró.
  const moneyByMethod = await tx
    .select({
      method: ticketGroup.paymentMethod,
      raised: sql<string>`coalesce(sum(${ticketGroup.totalAmount}), 0)`,
      purchases: count,
    })
    .from(ticketGroup)
    .where(paidGroup)
    .groupBy(ticketGroup.paymentMethod);
  const [{ paidTypes }] = await tx
    .select({
      paidTypes: sql<number>`(count(*) filter (where ${ticketType.price} > 0))::int`,
    })
    .from(ticketType)
    .where(inArray(ticketType.eventId, found));

  // Repetidores: las personas que ingresaron y ya habían ingresado a un
  // evento de una fecha anterior (por la fecha, no por horas).
  const startsAt = earliestOf(nights.map(nightStartOf));
  const people = [
    ...new Set(
      (
        await tx
          .selectDistinct({ person: personOf(ticket.dni) })
          .from(ticket)
          .where(and(eq(ticket.kind, 'valid'), entered))
      )
        .map((row) => row.person)
        .filter((person) => person.length >= MIN_PERSON_LENGTH),
    ),
  ];
  let returning = 0;
  if (people.length > 0 && startsAt) {
    const cutoff = nightKeyStart(nightKeyOf(startsAt)).toISOString();
    const previousEntryAt = sql`coalesce((select min(${emittedTicketScan.scannedAt}) from ${emittedTicketScan} where ${emittedTicketScan.emittedTicketId} = ${emittedTicket.id}), ${emittedTicket.scannedAt})`;
    const rows = await tx
      .selectDistinct({ person: personOf(emittedTicket.dni) })
      .from(emittedTicket)
      .innerJoin(ticketGroup, eq(ticketGroup.id, emittedTicket.ticketGroupId))
      .innerJoin(event, eq(event.id, emittedTicket.eventId))
      .where(
        and(
          inArray(personOf(emittedTicket.dni), people),
          eq(event.isDeleted, false),
          sql`not (${inArray(emittedTicket.eventId, found)})`,
          sql`(${nightStart}) < ${cutoff}::timestamptz`,
          isNightTicketGroup,
          eq(emittedTicket.scanned, true),
          sql`(${windowStart} is null or ${previousEntryAt} >= ${windowStart})`,
          sql`(${windowEnd} is null or ${previousEntryAt} <= ${windowEnd})`,
        ),
      );
    returning = rows.length;
  }

  return buildNightReport({
    nights,
    timing,
    demographicRows,
    moneyByDay,
    moneyByMethod,
    hasPaidTypes: paidTypes > 0,
    repeat: { people: people.length, returning },
  });
}

/** El inicio de la noche de un evento, según su horario de ingreso. */
function nightStartOf(metrics: NightMetrics) {
  return metrics.entryWindow.from
    ? shiftHours(metrics.entryWindow.from, ENTRY_WINDOW_HOURS_BEFORE_START)
    : null;
}

function nightEndOf(metrics: NightMetrics) {
  return metrics.entryWindow.to
    ? shiftHours(metrics.entryWindow.to, -ENTRY_WINDOW_HOURS_AFTER_END)
    : null;
}

function shiftHours(iso: string, hours: number) {
  return new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString();
}

function earliestOf(values: (string | null)[]) {
  return values.reduce<string | null>(earliest, null);
}

function latestOf(values: (string | null)[]) {
  return values.reduce<string | null>(latest, null);
}

type ReportRows = {
  nights: NightMetrics[];
  timing: {
    bucket: AnticipationBucket | null;
    duringNight: boolean;
    day: string;
    valid: number;
    entered: number;
  }[];
  demographicRows: {
    gender: string;
    birthDate: string;
    nightDate: string | null;
    repeats: number;
    valid: number;
    entered: number;
  }[];
  moneyByDay: { day: string; raised: string; purchases: number }[];
  moneyByMethod: {
    method: PaymentMethod | null;
    raised: string;
    purchases: number;
  }[];
  hasPaidTypes: boolean;
  repeat: NightReport['repeat'];
};

/** Arma el informe con lo que devolvió la base (sin consultas: se prueba solo). */
export function buildNightReport(rows: ReportRows): NightReport {
  const { nights } = rows;
  const asOf = nights[0].asOf;
  const startsAt = earliestOf(nights.map(nightStartOf));
  const endsAt = latestOf(nights.map(nightEndOf));
  const countsUntil = latestOf(nights.map((night) => night.entryWindow.to));

  const totals = {
    ...sumNightMetrics(nights),
    firstEntryAt: earliestOf(nights.map((night) => night.firstEntryAt)),
    lastEntryAt: latestOf(nights.map((night) => night.lastEntryAt)),
  };

  // Por tipo, en centavos para que la suma dé justo lo de cada evento.
  const typeRows = new Map<string, NightReport['byTicketType'][number]>();
  for (const night of nights) {
    for (const type of night.byTicketType) {
      const key = `${type.category}|${type.name.trim().toLowerCase()}`;
      const row = typeRows.get(key) ?? {
        name: type.name.trim(),
        category: type.category,
        valid: 0,
        entered: 0,
        raised: 0,
        paidTickets: 0,
      };
      row.valid += type.valid;
      row.entered += type.entered;
      row.raised += Math.round(type.raised * 100);
      row.paidTickets += type.paidTickets;
      typeRows.set(key, row);
    }
  }
  const byTicketType = [...typeRows.values()].map((row) => ({
    ...row,
    raised: row.raised / 100,
  }));

  const organizerRows = new Map<
    string | null,
    NightReport['byOrganizer'][number]
  >();
  for (const night of nights) {
    for (const row of night.byOrganizer) {
      const current = organizerRows.get(row.id) ?? {
        ...row,
        valid: 0,
        entered: 0,
      };
      current.valid += row.valid;
      current.entered += row.entered;
      organizerRows.set(row.id, current);
    }
  }
  const byOrganizer = [...organizerRows.values()].sort(
    (a, b) =>
      b.valid - a.valid ||
      b.entered - a.entered ||
      a.name.localeCompare(b.name),
  );

  const perMinute = new Map<string, number>();
  for (const night of nights) {
    for (const { minute, entries } of night.entriesPerMinute) {
      perMinute.set(minute, (perMinute.get(minute) ?? 0) + entries);
    }
  }
  const minutes = [...perMinute.entries()]
    .map(([minute, entries]) => ({ minute, entries }))
    .sort((a, b) => a.minute.localeCompare(b.minute));

  const anticipation = ANTICIPATION_BUCKETS.map((key) => ({
    bucket: key,
    ...emptyCount(),
  }));
  const duringNight = emptyCount();
  const days = new Map<string, NightMetricsCount>();
  for (const row of rows.timing) {
    const day = days.get(row.day) ?? emptyCount();
    day.valid += row.valid;
    day.entered += row.entered;
    days.set(row.day, day);
    if (!row.bucket) continue;
    const target = anticipation.find((item) => item.bucket === row.bucket)!;
    target.valid += row.valid;
    target.entered += row.entered;
    if (row.duringNight) {
      duringNight.valid += row.valid;
      duringNight.entered += row.entered;
    }
  }

  return {
    asOf,
    nightKey: startsAt ? nightKeyOf(startsAt) : null,
    status: nightStatus(
      nights.map((night) => night.event),
      asOf,
    ),
    startsAt,
    endsAt,
    countsUntil,
    events: nights,
    totals,
    byTicketType,
    byOrganizer,
    entries: {
      ...entryCurve(minutes, startsAt),
      quartiles: arrivalQuartiles(minutes),
    },
    hasPaidTickets: rows.hasPaidTypes || totals.raised > 0,
    money: {
      raised: totals.raised,
      purchases: rows.moneyByDay.reduce((sum, row) => sum + row.purchases, 0),
      paidTickets: byTicketType.reduce((sum, row) => sum + row.paidTickets, 0),
      withoutTickets: Math.round(totals.raisedUnallocated * 100) / 100,
      byDay: rows.moneyByDay.map((row) => ({
        day: row.day,
        raised: Number(row.raised),
        purchases: row.purchases,
      })),
      byMethod: rows.moneyByMethod
        .map((row) => ({
          method: row.method,
          raised: Number(row.raised),
          purchases: row.purchases,
        }))
        // Un medio que no cobró nada (compras pagas de $0) no aporta al desglose.
        .filter((row) => row.raised > 0)
        .sort((a, b) => b.raised - a.raised),
    },
    ticketsByDay: [...days.entries()]
      .map(([day, value]) => ({ day, ...value }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    anticipation: { buckets: anticipation, duringNight },
    demographics: demographicsOf(rows.demographicRows),
    repeat: rows.repeat,
  };
}

/**
 * Los ingresos por tramo de 15 minutos, contados desde el inicio de la noche
 * (o desde la hora en punto del primer ingreso, si no tiene inicio).
 */
export function entryCurve(
  minutes: { minute: string; entries: number }[],
  startsAt: string | null,
): Pick<NightReport['entries'], 'perStep' | 'peak'> {
  if (minutes.length === 0) return { perStep: [], peak: null };
  const step = ENTRY_CURVE_STEP_MINUTES * 60_000;
  const base = startsAt
    ? new Date(startsAt).getTime()
    : Math.floor(new Date(minutes[0].minute).getTime() / 3_600_000) * 3_600_000;

  const byStep = new Map<number, number>();
  for (const { minute, entries } of minutes) {
    const index = Math.floor((new Date(minute).getTime() - base) / step);
    byStep.set(index, (byStep.get(index) ?? 0) + entries);
  }
  const indexes = [...byStep.keys()];
  const first = Math.min(...indexes);
  const last = Math.max(...indexes);
  const perStep = Array.from({ length: last - first + 1 }, (_, offset) => {
    const index = first + offset;
    return {
      at: new Date(base + index * step).toISOString(),
      offsetMinutes: index * ENTRY_CURVE_STEP_MINUTES,
      entries: byStep.get(index) ?? 0,
    };
  });
  const peak = perStep.reduce((best, item) =>
    item.entries > best.entries ? item : best,
  );
  return { perStep, peak: { at: peak.at, entries: peak.entries } };
}

/** El minuto en que ya había ingresado el 25 %, la mitad y el 75 %. */
export function arrivalQuartiles(
  minutes: { minute: string; entries: number }[],
): NightReport['entries']['quartiles'] {
  const total = minutes.reduce((sum, item) => sum + item.entries, 0);
  if (total === 0) return null;
  const at = (fraction: number) => {
    let cumulative = 0;
    for (const item of minutes) {
      cumulative += item.entries;
      if (cumulative >= total * fraction) return item.minute;
    }
    return minutes[minutes.length - 1].minute;
  };
  return { p25: at(0.25), p50: at(0.5), p75: at(0.75) };
}

/** Años cumplidos el día de la noche; `null` si la fecha no sirve. */
export function ageOn(
  birthDate: string,
  nightDate: string | null,
): number | null {
  if (!nightDate) return null;
  const birth = tryDateOnlyToLocalDate(birthDate);
  const night = tryDateOnlyToLocalDate(nightDate);
  if (!birth || !night) return null;
  let age = night.getFullYear() - birth.getFullYear();
  if (
    night.getMonth() < birth.getMonth() ||
    (night.getMonth() === birth.getMonth() && night.getDate() < birth.getDate())
  ) {
    age -= 1;
  }
  return age >= MIN_AGE && age <= MAX_AGE ? age : null;
}

function demographicsOf(
  rows: ReportRows['demographicRows'],
): NightReport['demographics'] {
  const genders = new Map<string, NightMetricsCount>();
  const ages = new Map<number, NightMetricsCount>();
  const unknownAge = emptyCount();
  const bulkLoaded = emptyCount();
  const add = (target: NightMetricsCount, row: NightMetricsCount) => {
    target.valid += row.valid;
    target.entered += row.entered;
  };

  for (const row of rows) {
    const bulk = row.repeats >= BULK_LOAD_MIN_REPEATS;
    if (bulk) add(bulkLoaded, row);
    const gender = bulk || !row.gender.trim() ? 'unknown' : row.gender;
    const genderCount = genders.get(gender) ?? emptyCount();
    add(genderCount, row);
    genders.set(gender, genderCount);

    const age = bulk ? null : ageOn(row.birthDate, row.nightDate);
    if (age === null) {
      add(unknownAge, row);
      continue;
    }
    const ageCount = ages.get(age) ?? emptyCount();
    add(ageCount, row);
    ages.set(age, ageCount);
  }

  const byAge = [...ages.entries()]
    .map(([age, value]) => ({ age, ...value }))
    .sort((a, b) => a.age - b.age);
  return {
    byGender: [...genders.entries()]
      .map(([gender, value]) => ({ gender, ...value }))
      // "Sin dato" al final; el resto, de más a menos.
      .sort(
        (a, b) =>
          Number(a.gender === 'unknown') - Number(b.gender === 'unknown') ||
          b.valid - a.valid ||
          a.gender.localeCompare(b.gender),
      ),
    byAge,
    ageBands: ageBands(byAge),
    unknownAge,
    bulkLoaded,
  };
}

const AGE_WINDOW_YEARS = 6;
const AGE_WINDOW_SHARE = 0.8;
const FIXED_AGE_BANDS: { label: string; from: number; to: number }[] = [
  { label: 'Menos de 18', from: 0, to: 17 },
  { label: '18 a 20', from: 18, to: 20 },
  { label: '21 a 24', from: 21, to: 24 },
  { label: '25 a 29', from: 25, to: 29 },
  { label: '30 a 39', from: 30, to: 39 },
  { label: '40 o más', from: 40, to: Infinity },
];

/**
 * Las edades en tramos para mostrar. Si el 80 % cae en 6 años seguidos (un
 * egreso, una fiesta de 18 a 23), va año por año con las puntas juntas; si
 * no, en tramos fijos. Se mide sobre los que ingresaron (o sobre todas las
 * entradas, si todavía no ingresó nadie).
 */
export function ageBands(
  byAge: (NightMetricsCount & { age: number })[],
): (NightMetricsCount & { label: string })[] {
  if (byAge.length === 0) return [];
  const weight = byAge.some((row) => row.entered > 0)
    ? (row: NightMetricsCount) => row.entered
    : (row: NightMetricsCount) => row.valid;
  const total = byAge.reduce((sum, row) => sum + weight(row), 0);
  const sum = (rows: typeof byAge, label: string) => ({
    label,
    valid: rows.reduce((acc, row) => acc + row.valid, 0),
    entered: rows.reduce((acc, row) => acc + row.entered, 0),
  });

  let best: { from: number; covered: number } | null = null;
  for (const { age: from } of byAge) {
    const covered = byAge
      .filter((row) => row.age >= from && row.age < from + AGE_WINDOW_YEARS)
      .reduce((acc, row) => acc + weight(row), 0);
    if (!best || covered > best.covered) best = { from, covered };
  }

  if (best && total > 0 && best.covered >= total * AGE_WINDOW_SHARE) {
    const inside = byAge.filter(
      (row) =>
        row.age >= best.from &&
        row.age < best.from + AGE_WINDOW_YEARS &&
        weight(row) > 0,
    );
    const first = inside[0]?.age ?? best.from;
    const last = inside[inside.length - 1]?.age ?? best.from;
    const below = byAge.filter((row) => row.age < first);
    const above = byAge.filter((row) => row.age > last);
    const yearly = Array.from({ length: last - first + 1 }, (_, index) => {
      const age = first + index;
      return sum(
        byAge.filter((row) => row.age === age),
        `${age}`,
      );
    });
    return [
      ...(below.length ? [sum(below, `${first - 1} o menos`)] : []),
      ...yearly,
      ...(above.length ? [sum(above, `${last + 1} o más`)] : []),
    ];
  }

  const bands = FIXED_AGE_BANDS.map((band) =>
    sum(
      byAge.filter((row) => row.age >= band.from && row.age <= band.to),
      band.label,
    ),
  );
  const firstUsed = bands.findIndex((band) => band.valid > 0);
  const lastUsed = bands.findLastIndex((band) => band.valid > 0);
  return bands.slice(firstUsed, lastUsed + 1);
}

// ── Las noches de la productora ──────────────────────────────────────────────

export type NightListItem = {
  /** La fecha (YYYY-MM-DD, ver nightKeyOf: el día cortando a las 06:00). */
  key: string;
  startsAt: string;
  events: {
    id: string;
    slug: string;
    name: string;
    inviteCondition: 'TRADITIONAL' | 'INVITATION' | 'SIMPLE';
    startsAt: string;
  }[];
};

/**
 * Las noches de la productora, de la más nueva a la más vieja, con sus
 * eventos (sin los borrados ni los que no tienen ninguna fecha).
 */
export async function getNightList(db: Db): Promise<NightListItem[]> {
  const start = sql<string>`(${nightStart})`;
  const rows = await db
    .select({
      id: event.id,
      slug: event.slug,
      name: event.name,
      inviteCondition: event.inviteCondition,
      startsAt: start,
      key: nightKeySql(nightStart),
    })
    .from(event)
    .where(and(eq(event.isDeleted, false), sql`${start} is not null`))
    .orderBy(sql`${start} desc`, asc(event.name));

  const nights = new Map<string, NightListItem>();
  for (const row of rows) {
    if (!row.key) continue;
    const night = nights.get(row.key) ?? {
      key: row.key,
      startsAt: toIso(row.startsAt)!,
      events: [],
    };
    const startsAt = toIso(row.startsAt)!;
    night.events.push({
      id: row.id,
      slug: row.slug,
      name: row.name,
      inviteCondition: row.inviteCondition,
      startsAt,
    });
    if (startsAt < night.startsAt) night.startsAt = startsAt;
    nights.set(row.key, night);
  }
  for (const night of nights.values()) {
    night.events.sort(
      (a, b) =>
        a.startsAt.localeCompare(b.startsAt) || a.name.localeCompare(b.name),
    );
  }
  return [...nights.values()];
}

/**
 * La fecha que conviene mostrar primero: la de hoy (cortando a las 06:00),
 * si no la última que ya pasó y, si no hubo ninguna, la próxima.
 */
export function defaultNightKey(nights: NightListItem[], now = new Date()) {
  const today = nightKeyOf(now);
  return (
    nights.find((night) => night.key <= today)?.key ??
    nights[nights.length - 1]?.key ??
    null
  );
}

// ── Fechas anteriores, para comparar ────────────────────────────────────────

/**
 * Con qué comparar estos eventos (ver NightBaseline en '@/lib/night-stats'):
 * las fechas anteriores a la suya (por nightKey: nunca la misma fecha) de los
 * últimos BASELINE_LOOKBACK_DAYS días, cerradas a `asOf` (todos sus eventos)
 * y con BASELINE_MIN_ENTERED ingresos o más; hasta BASELINE_MAX_DATES, de la
 * más nueva a la más vieja. Una fecha son todos sus eventos juntos y es "sólo
 * invitaciones" si todos lo son. Se prefieren las del mismo tipo que estos
 * eventos; si no hay ninguna, se usan las del otro (`sameKind: false`).
 */
export async function getBaseline(
  db: Db,
  eventIds: string[],
  asOf: string | Date = new Date(),
  { statementTimeoutMs }: { statementTimeoutMs?: number } = {},
): Promise<NightBaseline> {
  const empty: NightBaseline = {
    nightKey: null,
    invitationOnly: false,
    sameKind: true,
    dates: [],
    attendance: null,
    curve: [],
  };
  const ids = [...new Set(eventIds)];
  if (ids.length === 0) return empty;
  const now = new Date(asOf);

  return readOnly(db, statementTimeoutMs, async (tx) => {
    const [selected] = await tx
      .select({
        startsAt: sql<string | null>`min(${nightStart})`,
        invitationOnly: sql<boolean>`coalesce(bool_and(${event.inviteCondition} = 'INVITATION'), false)`,
      })
      .from(event)
      .where(and(inArray(event.id, ids), eq(event.isDeleted, false)));
    if (!selected?.startsAt) return empty;
    const { invitationOnly } = selected;
    const nightKey = nightKeyOf(toIso(selected.startsAt)!);
    const from = nightKeyStart(addDays(nightKey, -BASELINE_LOOKBACK_DAYS));
    const until = nightKeyStart(nightKey);

    const candidates = await tx
      .select({
        id: event.id,
        key: nightKeySql(nightStart),
        invitation: sql<boolean>`${event.inviteCondition} = 'INVITATION'`,
        closed: sql<boolean>`coalesce((${windowEnd}) < ${now.toISOString()}::timestamptz, false)`,
      })
      .from(event)
      .where(
        and(
          eq(event.isDeleted, false),
          sql`not (${inArray(event.id, ids)})`,
          sql`(${nightStart}) >= ${from.toISOString()}::timestamptz`,
          sql`(${nightStart}) < ${until.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(sql`(${nightStart}) desc`);

    // Por fecha: sólo invitaciones si todos sus eventos lo son; cerrada si
    // todos cerraron (una en curso todavía no tiene su curva entera).
    const byKey = new Map<
      string,
      { ids: string[]; invitation: boolean; closed: boolean }
    >();
    for (const row of candidates) {
      if (!row.key) continue;
      const date = byKey.get(row.key) ?? {
        ids: [],
        invitation: true,
        closed: true,
      };
      date.ids.push(row.id);
      date.invitation &&= row.invitation;
      date.closed &&= row.closed;
      byKey.set(row.key, date);
    }
    const closedKeys = [...byKey.keys()].filter(
      (key) => byKey.get(key)!.closed,
    );
    const sameKindKeys = closedKeys.filter(
      (key) => byKey.get(key)!.invitation === invitationOnly,
    );

    // Recorre las fechas de a tandas hasta juntar las que alcanzan.
    const choose = async (keys: string[]) => {
      const chosen: NightMetrics[][] = [];
      for (
        let offset = 0;
        offset < keys.length && chosen.length < BASELINE_MAX_DATES;
        offset += BASELINE_MAX_DATES * 2
      ) {
        const batch = keys.slice(offset, offset + BASELINE_MAX_DATES * 2);
        const metrics = await computeNightMetrics(
          tx,
          batch.flatMap((key) => byKey.get(key)!.ids),
          { kind: 'all' },
          { byOrganizer: false, entriesPerMinute: true },
        );
        for (const key of batch) {
          const events = metrics.filter((night) => night.nightKey === key);
          const totals = sumNightMetrics(events);
          if (
            totals.tickets.valid > 0 &&
            totals.tickets.entered >= BASELINE_MIN_ENTERED &&
            chosen.length < BASELINE_MAX_DATES
          ) {
            chosen.push(events);
          }
        }
      }
      return chosen;
    };

    let sameKind = true;
    let chosen = await choose(sameKindKeys);
    if (chosen.length === 0) {
      sameKind = false;
      chosen = await choose(
        closedKeys.filter((key) => !sameKindKeys.includes(key)),
      );
    }
    return {
      ...baselineOf(chosen),
      nightKey,
      invitationOnly,
      sameKind: chosen.length > 0 ? sameKind : true,
    };
  });
}

/**
 * Arma la comparación con los eventos de cada fecha elegida (sin consultas:
 * se prueba solo). La curva y la asistencia son promedio por fecha.
 */
export function baselineOf(
  dates: NightMetrics[][],
): Pick<NightBaseline, 'dates' | 'attendance' | 'curve'> {
  const rows = dates.flatMap((events) => {
    const startsAt = earliestOf(events.map(nightStartOf));
    if (!startsAt) return [];
    const totals = sumNightMetrics(events);
    const minutes = new Map<string, number>();
    for (const night of events) {
      for (const { minute, entries } of night.entriesPerMinute) {
        minutes.set(minute, (minutes.get(minute) ?? 0) + entries);
      }
    }
    const { perStep } = entryCurve(
      [...minutes.entries()]
        .map(([minute, entries]) => ({ minute, entries }))
        .sort((a, b) => a.minute.localeCompare(b.minute)),
      startsAt,
    );
    return [
      {
        key: nightKeyOf(startsAt),
        startsAt,
        valid: totals.tickets.valid,
        entered: totals.tickets.entered,
        perStep,
      },
    ];
  });
  if (rows.length === 0) return { dates: [], attendance: null, curve: [] };

  const shares = new Map<number, number>();
  for (const row of rows) {
    for (const step of row.perStep) {
      shares.set(
        step.offsetMinutes,
        (shares.get(step.offsetMinutes) ?? 0) + step.entries / row.valid,
      );
    }
  }
  const offsets = [...shares.keys()].sort((a, b) => a - b);
  const curve: NightBaseline['curve'] = [];
  for (
    let offset = offsets[0];
    offset <= offsets[offsets.length - 1];
    offset += ENTRY_CURVE_STEP_MINUTES
  ) {
    curve.push({
      offsetMinutes: offset,
      share: (shares.get(offset) ?? 0) / rows.length,
    });
  }

  const rates = rows
    .map((row) => (row.entered / row.valid) * 100)
    .sort((a, b) => a - b);
  return {
    dates: rows.map(({ key, startsAt, valid, entered }) => ({
      key,
      startsAt,
      valid,
      entered,
    })),
    attendance: {
      mean: rates.reduce((sum, rate) => sum + rate, 0) / rates.length,
      median: quantile(rates, 0.5),
      p25: quantile(rates, 0.25),
      p75: quantile(rates, 0.75),
    },
    curve,
  };
}

/** El cuantil `q` de valores ordenados, interpolando entre los vecinos. */
function quantile(sorted: number[], q: number) {
  const position = (sorted.length - 1) * q;
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

// ── Temporada: varias noches de un rango de fechas ──────────────────────────

/** Las fechas de un rango con lo que hace falta para la tabla y el gráfico. */
export type SeasonNight = {
  /** La fecha (YYYY-MM-DD, ver nightKeyOf: el día cortando a las 06:00). */
  key: string;
  startsAt: string | null;
  /**
   * El estado de sus eventos juntos (ver nightStatus): `live` y `after`
   * todavía pueden sumar ingresos; la asistencia del rango y los promedios
   * por fecha usan sólo las `closed`.
   */
  status: NightStatus;
  events: { id: string; name: string }[];
  /** Todos sus eventos son con invitación. */
  invitationOnly: boolean;
  tickets: { valid: number; sold: number; entered: number };
  organizers: NightMetricsCount;
  /** Entradas de reservas sin pagar (no suman en los totales). */
  unpaid: number;
  raised: number;
  /** Entradas válidas según cuánto antes se sacaron. */
  anticipation: Record<AnticipationBucket, number>;
  /**
   * Personas (por DNI) que ingresaron, y cuántas ya habían ingresado a un
   * evento de una fecha anterior de la productora (como en el resumen).
   */
  people: { entered: number; returning: number };
};

export type SeasonReport = {
  /** Primera y última noche del rango (YYYY-MM-DD), las dos incluidas. */
  from: string;
  to: string;
  asOf: string;
  /** De la más vieja a la más nueva. */
  nights: SeasonNight[];
  /** Todas las noches del rango sumadas (ver `sumNightMetrics`). */
  totals: NightMetricsTotals;
  /** Por quien vendió o invitó, en todo el rango; `nights`: en cuántas vendió. */
  byOrganizer: (NightMetricsCount & {
    id: string | null;
    name: string;
    nights: number;
  })[];
  /**
   * Personas distintas que ingresaron en el rango, por cuántas noches del
   * rango vinieron, y cuántas ya habían venido antes del rango.
   */
  people: {
    total: number;
    once: number;
    twice: number;
    threeOrMore: number;
    cameBefore: number;
  };
  hasPaidTickets: boolean;
  /** Asistencia, promedios por fecha y mejores fechas: sólo las cerradas. */
  summary: SeasonSummary;
};

export type SeasonSummary = {
  /** Cuántas fechas del rango ya cerraron. */
  closed: number;
  /**
   * La asistencia del rango (ver rangeAttendance): Σ ingresaron / Σ entradas
   * de las fechas cerradas; las abiertas y las que vienen, aparte.
   */
  attendance: RangeAttendance;
  /** Promedio por fecha cerrada (0 si ninguna cerró). */
  averages: {
    valid: number;
    entered: number;
    /** Promedio por fecha cerrada con venta (`tickets.sold > 0`); null si no hubo. */
    raised: number | null;
  };
  /**
   * Las fechas de las 3 mejores noches cerradas, de mayor a menor (a igual
   * valor, la más nueva primero). Una noche con 0 no entra. En asistencia,
   * sólo las de `SEASON_BEST_ATTENDANCE_MIN_TICKETS` entradas o más.
   */
  best: { entered: string[]; attendance: string[]; raised: string[] };
};

export type SeasonReportOptions = Pick<
  NightMetricsOptions,
  'byOrganizer' | 'statementTimeoutMs'
> & { now?: Date };

/** Un rango de más días no se pide de una vez (una temporada entra holgada). */
export const SEASON_MAX_DAYS = 400;

/** Una noche más chica no entra en "mejor asistencia": un 100 % de 5 no dice nada. */
export const SEASON_BEST_ATTENDANCE_MIN_TICKETS = 50;

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * Las fechas de `from` a `to` (YYYY-MM-DD, incluidas: los eventos que
 * empiezan desde las 06:00 de `from` hasta antes de las 06:00 del día
 * siguiente a `to`), cada una con sus eventos sumados. Cuenta igual que el
 * resumen del evento.
 */
export async function getSeasonReport(
  db: Db,
  { from, to }: { from: string; to: string },
  options: SeasonReportOptions = {},
): Promise<SeasonReport> {
  const events = await getNightsBetween(db, {
    from: nightKeyStart(from),
    to: new Date(nightKeyStart(addDays(to, 1)).getTime() - 1),
  });
  const ids = events.map((row) => row.id);
  const empty: SeasonReport = {
    from,
    to,
    asOf: (options.now ?? new Date()).toISOString(),
    nights: [],
    totals: sumNightMetrics([]),
    byOrganizer: [],
    people: { total: 0, once: 0, twice: 0, threeOrMore: 0, cameBefore: 0 },
    hasPaidTickets: false,
    summary: seasonSummary([]),
  };
  if (ids.length === 0) return empty;

  return readOnly(db, options.statementTimeoutMs, async (tx) => {
    const metrics = await computeNightMetrics(
      tx,
      ids,
      { kind: 'all' },
      { byOrganizer: options.byOrganizer, entriesPerMinute: false },
    );

    // Cuándo se sacaron las entradas, por evento.
    const ticket = nightTicketQuery(tx, ids, undefined, 'season_ticket');
    const hoursBefore = sql`extract(epoch from (${ticket.nightStart} - ${ticket.createdAt})) / 3600`;
    const timing = await tx
      .select({
        eventId: ticket.eventId,
        bucket: sql<AnticipationBucket | null>`case
          when ${ticket.nightStart} is null then null
          when ${hoursBefore} < 24 then 'lastDay'
          when ${hoursBefore} < 72 then 'days1to2'
          when ${hoursBefore} < 192 then 'days3to7'
          else 'moreThan7'
        end`,
        valid: sql<number>`count(*)::int`,
      })
      .from(ticket)
      .where(eq(ticket.kind, 'valid'))
      .groupBy(sql`1, 2`);

    const [{ paidTypes }] = await tx
      .select({
        paidTypes: sql<number>`(count(*) filter (where ${ticketType.price} > 0))::int`,
      })
      .from(ticketType)
      .where(inArray(ticketType.eventId, ids));

    // Quién vino a qué noche: todas las noches de la productora hasta el fin
    // del rango, para saber también quién ya había venido antes.
    const until = nightKeyStart(addDays(to, 1)).toISOString();
    const history = await tx
      .select({ id: event.id })
      .from(event)
      .where(
        and(
          eq(event.isDeleted, false),
          sql`(${nightStart}) < ${until}::timestamptz`,
        ),
      );
    const visited = nightTicketQuery(
      tx,
      history.map((row) => row.id),
      undefined,
      'visit_ticket',
    );
    const person = personOf(visited.dni);
    // Una vez por consulta (CTE): la usan las dos cuentas de abajo.
    const visits = tx.$with('visits').as(
      tx
        .selectDistinct({
          person: person.as('person'),
          night: nightKeySql(visited.nightStart).as('night'),
        })
        .from(visited)
        .where(
          and(
            eq(visited.kind, 'valid'),
            enteredInWindow(visited),
            sql`length(${person}) >= ${MIN_PERSON_LENGTH}`,
          ),
        ),
    );
    const withFirst = tx
      .select({
        person: visits.person,
        night: visits.night,
        first:
          sql<string>`min(${visits.night}) over (partition by ${visits.person})`.as(
            'first_night',
          ),
      })
      .from(visits)
      .as('with_first');
    const peopleByNight = await tx
      .with(visits)
      .select({
        night: withFirst.night,
        entered: sql<number>`count(*)::int`,
        returning: sql<number>`(count(*) filter (where ${withFirst.first} < ${withFirst.night}))::int`,
      })
      .from(withFirst)
      .where(sql`${withFirst.night} between ${from} and ${to}`)
      .groupBy(withFirst.night);
    const perPerson = tx
      .select({
        nights:
          sql<number>`(count(*) filter (where ${visits.night} between ${from} and ${to}))::int`.as(
            'nights',
          ),
        first: sql<string>`min(${visits.night})`.as('first_night'),
      })
      .from(visits)
      .groupBy(visits.person)
      .as('per_person');
    const loyalty = await tx
      .with(visits)
      .select({
        nights: sql<number>`least(${perPerson.nights}, 3)::int`,
        cameBefore: sql<boolean>`${perPerson.first} < ${from}`,
        people: sql<number>`count(*)::int`,
      })
      .from(perPerson)
      .where(sql`${perPerson.nights} > 0`)
      .groupBy(sql`1, 2`);

    return buildSeasonReport({
      from,
      to,
      asOf: options.now?.toISOString() ?? metrics[0]?.asOf ?? empty.asOf,
      metrics,
      timing,
      peopleByNight,
      loyalty,
      hasPaidTypes: paidTypes > 0,
    });
  });
}

type SeasonRows = {
  from: string;
  to: string;
  asOf: string;
  metrics: NightMetrics[];
  timing: {
    eventId: string;
    bucket: AnticipationBucket | null;
    valid: number;
  }[];
  peopleByNight: { night: string | null; entered: number; returning: number }[];
  loyalty: { nights: number; cameBefore: boolean; people: number }[];
  hasPaidTypes: boolean;
};

/** Arma la temporada con lo que devolvió la base (aparte, para probarlo solo). */
export function buildSeasonReport(rows: SeasonRows): SeasonReport {
  const byKey = new Map<string, NightMetrics[]>();
  for (const metrics of rows.metrics) {
    const key = metrics.nightKey;
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), metrics]);
  }
  const keyByEvent = new Map<string, string>();
  for (const [key, list] of byKey) {
    for (const metrics of list) keyByEvent.set(metrics.event.id, key);
  }
  const anticipationByKey = new Map<
    string,
    Record<AnticipationBucket, number>
  >();
  for (const row of rows.timing) {
    const key = keyByEvent.get(row.eventId);
    if (!key || !row.bucket) continue;
    const buckets =
      anticipationByKey.get(key) ??
      (Object.fromEntries(
        ANTICIPATION_BUCKETS.map((bucket) => [bucket, 0]),
      ) as Record<AnticipationBucket, number>);
    buckets[row.bucket] += row.valid;
    anticipationByKey.set(key, buckets);
  }
  const peopleByKey = new Map(
    rows.peopleByNight.flatMap((row) =>
      row.night
        ? [[row.night, { entered: row.entered, returning: row.returning }]]
        : [],
    ),
  );

  const nights: SeasonNight[] = [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => {
      const totals = sumNightMetrics(list);
      return {
        key,
        startsAt: earliestOf(list.map(nightStartOf)),
        status: nightStatus(
          list.map((metrics) => metrics.event),
          rows.asOf,
        ),
        events: [...list]
          .sort(
            (a, b) =>
              (nightStartOf(a) ?? '').localeCompare(nightStartOf(b) ?? '') ||
              a.event.name.localeCompare(b.event.name),
          )
          .map((metrics) => ({
            id: metrics.event.id,
            name: metrics.event.name,
          })),
        invitationOnly: list.every(
          (metrics) => metrics.event.inviteCondition === 'INVITATION',
        ),
        tickets: {
          valid: totals.tickets.valid,
          sold: totals.tickets.sold,
          entered: totals.tickets.entered,
        },
        organizers: totals.organizers,
        unpaid: Object.values(totals.unpaid).reduce((a, b) => a + b, 0),
        raised: roundMoney(totals.raised),
        anticipation:
          anticipationByKey.get(key) ??
          (Object.fromEntries(
            ANTICIPATION_BUCKETS.map((bucket) => [bucket, 0]),
          ) as Record<AnticipationBucket, number>),
        people: peopleByKey.get(key) ?? { entered: 0, returning: 0 },
      };
    });

  const organizers = new Map<
    string,
    NightMetricsCount & { id: string | null; name: string; keys: Set<string> }
  >();
  for (const metrics of rows.metrics) {
    const key = keyByEvent.get(metrics.event.id);
    for (const row of metrics.byOrganizer) {
      const id = row.id ?? '';
      const current = organizers.get(id) ?? {
        id: row.id,
        name: row.name,
        valid: 0,
        entered: 0,
        keys: new Set<string>(),
      };
      current.valid += row.valid;
      current.entered += row.entered;
      if (key && row.valid > 0) current.keys.add(key);
      organizers.set(id, current);
    }
  }
  const byOrganizer = [...organizers.values()]
    .filter((row) => row.valid > 0)
    .map(({ keys, ...row }) => ({ ...row, nights: keys.size }))
    .sort(
      (a, b) =>
        b.valid - a.valid ||
        b.entered - a.entered ||
        a.name.localeCompare(b.name),
    );

  const people = { total: 0, once: 0, twice: 0, threeOrMore: 0, cameBefore: 0 };
  for (const row of rows.loyalty) {
    people.total += row.people;
    if (row.nights === 1) people.once += row.people;
    else if (row.nights === 2) people.twice += row.people;
    else people.threeOrMore += row.people;
    if (row.cameBefore) people.cameBefore += row.people;
  }

  const totals = sumNightMetrics(rows.metrics);
  return {
    from: rows.from,
    to: rows.to,
    asOf: rows.asOf,
    nights,
    totals: { ...totals, raised: roundMoney(totals.raised) },
    byOrganizer,
    people,
    hasPaidTickets:
      rows.hasPaidTypes || totals.raised > 0 || totals.tickets.sold > 0,
    summary: seasonSummary(nights),
  };
}

/** Asistencia, promedios por fecha y mejores fechas de un rango (ver `SeasonSummary`). */
export function seasonSummary(nights: SeasonNight[]): SeasonSummary {
  const closed = nights.filter((night) => night.status === 'closed');
  const average = (values: number[]) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const withSales = closed.filter((night) => night.tickets.sold > 0);
  const top = (list: SeasonNight[], value: (night: SeasonNight) => number) =>
    list
      .filter((night) => value(night) > 0)
      .sort((a, b) => value(b) - value(a) || b.key.localeCompare(a.key))
      .slice(0, 3)
      .map((night) => night.key);
  const attendance = (night: SeasonNight) => attendanceRate(night.tickets);
  return {
    closed: closed.length,
    attendance: rangeAttendance(
      nights.map((night) => ({ status: night.status, ...night.tickets })),
    ),
    averages: {
      valid: average(closed.map((night) => night.tickets.valid)),
      entered: average(closed.map((night) => night.tickets.entered)),
      raised: withSales.length
        ? roundMoney(average(withSales.map((night) => night.raised)))
        : null,
    },
    best: {
      entered: top(closed, (night) => night.tickets.entered),
      attendance: top(
        closed.filter(
          (night) => night.tickets.valid >= SEASON_BEST_ATTENDANCE_MIN_TICKETS,
        ),
        attendance,
      ),
      raised: top(closed, (night) => night.raised),
    },
  };
}
