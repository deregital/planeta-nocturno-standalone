/**
 * "Mis invitados": las entradas que un organizador (o el equipo de un jefe)
 * tiene en un evento y si entraron. Lo arma `getMyGuests`
 * (src/server/services/myGuests.ts); acá están los tipos y las cuentas que
 * comparten la pantalla y las pruebas, sin nada del servidor.
 */

/**
 * Los mismos estados que cuenta nightMetrics.ts en `tickets`:
 * - `entered`: su primer escaneo cae dentro del horario de ingreso del
 *   evento.
 * - `pending`: nunca se escaneó ("Faltan entrar").
 * - `outsideWindow`: se escaneó, pero fuera de ese horario (una prueba): no
 *   cuenta como ingreso ni falta entrar (`scannedOutsideWindow`).
 */
export type GuestStatus = 'entered' | 'pending' | 'outsideWindow';

export type Guest = {
  id: string;
  fullName: string;
  ticketTypeName: string;
  /** Quien lo invitó o le vendió la entrada. */
  organizerId: string;
  /** El número del código de invitación con que sacó la entrada. */
  codeShortId: number | null;
  /** El "para quién" que anotó el organizador en su propio código. */
  sharedWith: string | null;
  /** El primer escaneo de la entrada. */
  entryAt: string | null;
  status: GuestStatus;
};

export type GuestOrganizer = { id: string; name: string; isMe: boolean };

export type MyGuests = {
  inviteCondition: 'TRADITIONAL' | 'INVITATION' | 'SIMPLE';
  /** El horario en que un escaneo cuenta como ingreso (de nightMetrics). */
  entryWindow: { from: string | null; to: string | null };
  /** Con `false`, son las entradas de quien mira; con `true`, de su equipo. */
  isTeam: boolean;
  organizers: GuestOrganizer[];
  guests: Guest[];
};

/**
 * Como `tickets` de nightMetrics, así todas las pantallas dan lo mismo:
 * `entered + outsideWindow + pending = valid`.
 */
export type GuestCount = {
  valid: number;
  entered: number;
  pending: number;
  outsideWindow: number;
};

export type GuestFilter = 'all' | 'missing' | 'entered' | 'outsideWindow';

export type GuestGroup = GuestOrganizer &
  GuestCount & {
    guests: Guest[];
  };

export function countGuests(guests: Guest[]): GuestCount {
  const count = {
    valid: guests.length,
    entered: 0,
    pending: 0,
    outsideWindow: 0,
  };
  for (const guest of guests) count[guest.status] += 1;
  return count;
}

/**
 * "Faltan entrar" son las que nunca se escanearon, como `pending` de
 * nightMetrics. Las escaneadas fuera de horario tienen su propio filtro.
 */
export function matchesFilter(guest: Guest, filter: GuestFilter) {
  if (filter === 'all') return true;
  if (filter === 'missing') return guest.status === 'pending';
  return guest.status === filter;
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Busca por nombre, por el "para quién" del código o por su número (#12). */
export function matchesSearch(guest: Guest, search: string) {
  const term = normalize(search);
  if (!term) return true;
  if (normalize(guest.fullName).includes(term)) return true;
  if (guest.sharedWith && normalize(guest.sharedWith).includes(term)) {
    return true;
  }
  const code = term.replace(/^#/, '');
  return (
    guest.codeShortId !== null &&
    /^\d+$/.test(code) &&
    guest.codeShortId === Number(code)
  );
}

const byName = (a: { fullName: string }, b: { fullName: string }) =>
  a.fullName.localeCompare(b.fullName, 'es', { sensitivity: 'base' });

/**
 * Los invitados por organizador, con la cuenta de cada uno (sin filtrar).
 * Primero quien mira, después por nombre. Un organizador sin entradas no
 * aparece.
 */
export function groupGuests(
  guests: Guest[],
  organizers: GuestOrganizer[],
): GuestGroup[] {
  const byOrganizer = new Map<string, Guest[]>();
  for (const guest of guests) {
    const list = byOrganizer.get(guest.organizerId) ?? [];
    list.push(guest);
    byOrganizer.set(guest.organizerId, list);
  }
  return organizers
    .filter((organizer) => byOrganizer.has(organizer.id))
    .map((organizer) => {
      const list = [...byOrganizer.get(organizer.id)!].sort(byName);
      return { ...organizer, ...countGuests(list), guests: list };
    })
    .sort(
      (a, b) =>
        Number(b.isMe) - Number(a.isMe) ||
        a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }),
    );
}

export function sortGuests(guests: Guest[]) {
  return [...guests].sort(byName);
}

/**
 * Si la puerta puede estar abierta: desde una hora antes del horario de
 * ingreso hasta que termina. Fuera de eso la lista no cambia y no hace falta
 * volver a pedirla.
 */
export function isEntryWindowLive(
  window: MyGuests['entryWindow'],
  now = Date.now(),
) {
  const from = window.from ? new Date(window.from).getTime() - 3_600_000 : null;
  const to = window.to ? new Date(window.to).getTime() : null;
  return (from === null || now >= from) && (to === null || now <= to);
}

/** Qué parte entró, de 0 a 100, para el ancho de la barra (no se muestra). */
export function enteredPercent({
  valid,
  entered,
}: Pick<GuestCount, 'valid' | 'entered'>) {
  return valid > 0 ? (entered / valid) * 100 : 0;
}
