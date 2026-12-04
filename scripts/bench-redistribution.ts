/**
 * Mide la redistribución del jefe de organizadores con muchos tickets.
 * Uso: BENCH_DB_URL=postgres://... [BENCH_LATENCY_MS=5] [BENCH_N=1000] npx tsx scripts/bench-redistribution.ts
 * Necesita una base copiada de la productora sembrada del stack (tenant_1_prueba).
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import pg from 'pg';

import { createDb } from '@/drizzle';

import {
  eventXorganizer,
  ticketGroup,
  ticketXorganizer,
} from '@/drizzle/schema';
import { applyChiefOrganizerInvitationDistribution } from '@/server/utils/chief-organizer-invitation-distribution';
import {
  allocateTicketXOrganizerShortIds,
  insertInvitationCodes,
} from '@/server/utils/ticketXOrganizerInvite';

const EVENT = '193928f1-ee44-4fa5-837f-184d93d2cfc8';
const CHIEF = 'fdcfee6a-dd0b-4c02-99b5-879cf632caba';
const GABI = '270f8de1-32ad-4b02-9b48-4e408358175a';
const HUGO = 'e28e7a6e-3da4-43a4-a547-ff88e5a25da5';
// Códigos ya usados en el seed (el jefe y Gabi): no se pueden mover.
const UC = 9;
const UG = 1;
const N = Number(process.env.BENCH_N ?? 1000);
const LATENCY = Number(process.env.BENCH_LATENCY_MS ?? 0);

const db = createDb(process.env.BENCH_DB_URL!);
let queries = 0;
// Cuenta cada ida y vuelta a la base y simula la latencia de red de producción.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const proto = pg.Client.prototype as any;
const origQuery = proto.query;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
proto.query = function (...a: any[]) {
  queries++;
  if (!LATENCY || typeof a[a.length - 1] === 'function') {
    return origQuery.apply(this, a);
  }
  return new Promise((r) => setTimeout(r, LATENCY)).then(() =>
    origQuery.apply(this, a),
  );
};

async function counts() {
  const rows = await db
    .select({
      organizerId: ticketXorganizer.organizerId,
      n: sql<number>`cast(count(*) as int)`,
    })
    .from(ticketXorganizer)
    .where(eq(ticketXorganizer.eventId, EVENT))
    .groupBy(ticketXorganizer.organizerId);
  return Object.fromEntries(rows.map((r) => [r.organizerId.slice(0, 4), r.n]));
}

async function setup() {
  // El jefe arranca con N tickets en su reserva; Gabi con 0; Hugo agregado con 0.
  await db.transaction(async (tx) => {
    await tx
      .delete(ticketXorganizer)
      .where(
        and(
          eq(ticketXorganizer.eventId, EVENT),
          isNull(ticketXorganizer.ticketId),
        ),
      );
    await tx
      .update(eventXorganizer)
      .set({
        ticketAmount: sql`(select count(*) from "ticketXOrganizer" t where t."eventId" = ${EVENT} and t."organizerId" = ${eventXorganizer.organizerId} and t."ticketId" is not null)`,
      })
      .where(eq(eventXorganizer.eventId, EVENT));
    await tx
      .update(eventXorganizer)
      .set({ ticketAmount: sql`${eventXorganizer.ticketAmount} + ${N}` })
      .where(
        and(
          eq(eventXorganizer.eventId, EVENT),
          eq(eventXorganizer.organizerId, CHIEF),
        ),
      );
    const [group] = await tx
      .insert(ticketGroup)
      .values({ eventId: EVENT, status: 'FREE', amountTickets: N })
      .returning();
    const shortIds = await allocateTicketXOrganizerShortIds(tx, EVENT, N);
    await insertInvitationCodes(
      tx,
      shortIds.map((shortId) => ({
        eventId: EVENT,
        organizerId: CHIEF,
        ticketGroupId: group.id,
        shortId,
      })),
    );
  });
}

/** Grupos de invitación cuyo amountTickets no coincide con sus códigos. */
async function groupMismatch() {
  const rows = await db.execute(sql`
    select g.id, g."amountTickets" as amount, count(t.code)::int as codes
    from "ticketGroup" g join "ticketXOrganizer" t on t."ticketGroupId" = g.id
    where t."eventId" = ${EVENT} group by g.id having g."amountTickets" <> count(t.code)`);
  return rows.rows.length === 0
    ? 'ok'
    : JSON.stringify(rows.rows.map((r) => `${r.amount}≠${r.codes}`));
}

async function step(
  label: string,
  input: { id: string; ticketAmount: number }[],
) {
  queries = 0;
  const t = performance.now();
  await applyChiefOrganizerInvitationDistribution(db, {
    chiefOrganizerId: CHIEF,
    eventId: EVENT,
    organizersInput: input.map((o) => ({
      ...o,
      type: 'INVITATION' as const,
    })) as Parameters<
      typeof applyChiefOrganizerInvitationDistribution
    >[1]['organizersInput'],
  });
  const ms = performance.now() - t;
  console.log(
    `${label.padEnd(42)} ${String(Math.round(ms)).padStart(7)} ms  ${String(queries).padStart(5)} queries  ${JSON.stringify(await counts())} grupos ${await groupMismatch()}`,
  );
}

async function main() {
  console.log(`N=${N} latencia simulada=${LATENCY} ms por query`);
  await setup();
  const half = Math.floor(N / 2);
  await step('jefe → Gabi todo', [
    { id: CHIEF, ticketAmount: UC },
    { id: GABI, ticketAmount: UG + N },
  ]);
  await step('Gabi → Hugo (nuevo) la mitad', [
    { id: CHIEF, ticketAmount: UC },
    { id: GABI, ticketAmount: UG + N - half },
    { id: HUGO, ticketAmount: half },
  ]);
  await step('todo vuelve al jefe', [
    { id: CHIEF, ticketAmount: UC + N },
    { id: GABI, ticketAmount: UG },
    { id: HUGO, ticketAmount: 0 },
  ]);
  await step('jefe saca a Hugo del evento', [
    { id: CHIEF, ticketAmount: UC + N },
    { id: GABI, ticketAmount: UG },
  ]);
  await db.$client.end();
}

main().catch(async (e) => {
  console.error(e);
  await db.$client.end();
  process.exit(1);
});
