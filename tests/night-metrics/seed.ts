/**
 * Lo que siembran las pruebas de métricas de la noche: compras con sus
 * entradas y los escaneos de cada una, en minutos desde START.
 */
import type { Pool } from 'pg';

import { randomUUID } from 'node:crypto';

export const START = new Date('2026-11-20T23:00:00.000Z');
export const at = (minutes: number) =>
  new Date(START.getTime() + minutes * 60_000).toISOString();

let shortId = 0;

export type GroupSeed = {
  eventId: string;
  status: 'PAID' | 'FREE' | 'BOOKED';
  paymentMethod?: 'MERCADO_PAGO' | 'TRANSFER' | 'ON_SITE' | 'TALO' | null;
  invitedById?: string | null;
  isOrganizerGroup?: boolean;
  totalAmount?: number;
  /** Cuándo se emitieron sus entradas, en minutos desde START. */
  createdAt?: number;
  /** Cuándo se acreditó el pago, en minutos desde START (si no, sin fecha). */
  paidAt?: number;
  /** Una entrada por elemento: los minutos de cada escaneo desde START. */
  tickets: {
    typeId: string;
    scans?: number[];
    legacyScanAt?: number;
    gender?: 'female' | 'male' | 'other' | '';
    dni?: string;
    birthDate?: string;
  }[];
};

export async function insertGroup(raw: Pool, seed: GroupSeed) {
  const groupId = randomUUID();
  const createdAt = at(seed.createdAt ?? -24 * 60);
  await raw.query(
    `INSERT INTO "ticketGroup" (id, status, "amountTickets", event_id, "invitedById",
       "isOrganizerGroup", "totalAmount", "paymentMethod", "createdAt", "paidAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      groupId,
      seed.status,
      seed.tickets.length,
      seed.eventId,
      seed.invitedById ?? null,
      seed.isOrganizerGroup ?? false,
      seed.totalAmount ?? 0,
      seed.paymentMethod ?? null,
      createdAt,
      seed.paidAt === undefined ? null : at(seed.paidAt),
    ],
  );

  // Lo reservado por tipo, como lo deja el checkout.
  const amountByType = new Map<string, number>();
  for (const ticket of seed.tickets) {
    amountByType.set(ticket.typeId, (amountByType.get(ticket.typeId) ?? 0) + 1);
  }
  for (const [typeId, amount] of amountByType) {
    await raw.query(
      `INSERT INTO "ticketTypePerGroup" ("ticketGroupId", "ticketTypeId", amount)
       VALUES ($1, $2, $3)`,
      [groupId, typeId, amount],
    );
  }

  for (const ticket of seed.tickets) {
    shortId += 1;
    const ticketId = randomUUID();
    const scans = ticket.scans ?? [];
    const lastScan =
      ticket.legacyScanAt ?? (scans.length ? Math.max(...scans) : null);
    await raw.query(
      `INSERT INTO "emittedTicket" (id, "fullName", dni, mail, gender, "phoneNumber",
         "birthDate", slug, "ticketTypeId", "ticketGroupId", "eventId", "shortId",
         scanned, "scannedAt", "createdAt")
       VALUES ($1, 'Persona', $2, 'persona@mail.test', $10, '+5491155550000',
         $12, $3, $4, $5, $6, $7, $8, $9, $11)`,
      [
        ticketId,
        ticket.dni ?? String(30_000_000 + shortId),
        `entrada-${ticketId.slice(0, 8)}`,
        ticket.typeId,
        groupId,
        seed.eventId,
        shortId,
        lastScan !== null,
        lastScan === null ? null : at(lastScan),
        ticket.gender ?? 'female',
        createdAt,
        ticket.birthDate ?? '2000-01-01',
      ],
    );
    for (const minutes of scans) {
      await raw.query(
        `INSERT INTO "emittedTicketScan" ("emittedTicketId", "scannedAt") VALUES ($1, $2)`,
        [ticketId, at(minutes)],
      );
    }
  }
  return groupId;
}
