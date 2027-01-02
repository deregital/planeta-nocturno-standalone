/**
 * Mesa de Trabajo: reglas compartidas por el servidor (router
 * `marketing`) y la pantalla.
 */

/** Nombre de la pantalla: cambiarlo acá lo cambia en toda la app. */
export const WORKBOARD_NAME = 'Mesa de Trabajo';
export const WORKBOARD_PATH = '/admin/workboard';
export const ARCHIVED_PATH = '/admin/workboard/archived';

export const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('es-AR')} ${count === 1 ? one : many}`;

export const STAGE_NAME_MAX_LENGTH = 30;
export const MAX_STAGES = 12;
export const GROUP_NAME_MAX_LENGTH = 30;
export const NOTE_MAX_LENGTH = 1000;
export const WHATSAPP_MESSAGE_MAX_LENGTH = 1000;

/** En el mensaje de WhatsApp, se cambia por el nombre de pila del contacto. */
export const NAME_PLACEHOLDER = '{nombre}';

/** Contactos por pedido (mandar, mover, agrupar o quitar). */
export const MAX_CONTACTS_PER_REQUEST = 20_000;

/** Tarjetas por etapa que se traen de entrada, y las que suma "Ver más". */
export const CARDS_PER_STAGE = 100;
export const MAX_CARDS_PER_STAGE = 1000;

/** Archivados por tanda: la lista crece para siempre y nunca se trae entera. */
export const ARCHIVED_PER_PAGE = 50;

/** Lo que se espera sin movimientos antes de volver a pedir el tablero. */
export const BOARD_REFRESH_DELAY_MS = 3000;

/**
 * Movimientos seguidos de la misma persona que quedan como uno en el historial.
 * También, lo que dura "Deshacer" un archivado sin dejar rastro.
 */
export const MERGE_MOVES_MINUTES = 5;

/** Filtro del tablero: los contactos que no tienen responsable. */
export const NO_ASSIGNEE = 'none';

export const STAGE_COLORS = [
  'slate',
  'blue',
  'cyan',
  'green',
  'amber',
  'red',
  'pink',
  'violet',
] as const;

export type StageColor = (typeof STAGE_COLORS)[number];

export function toStageColor(value: string): StageColor {
  return (STAGE_COLORS as readonly string[]).includes(value)
    ? (value as StageColor)
    : 'slate';
}

/**
 * Link al perfil, o null si lo que cargó la persona no es un usuario ("no
 * tengo"). Aceptamos "@usuario" y el link pegado entero.
 */
export function instagramUrl(value: string | null | undefined) {
  const handle = (value ?? '')
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/[/?].*$/, '');
  return /^[\w.]{1,30}$/.test(handle)
    ? `https://instagram.com/${handle}`
    : null;
}

/** El mensaje para una persona, con su nombre de pila. */
export function fillWhatsappMessage(message: string, fullName: string) {
  const [first = ''] = fullName.trim().split(/\s+/);
  // Muchos se cargan todo en mayúsculas o en minúsculas: "Hola JUAN" suena a grito.
  const name =
    first === first.toUpperCase() || first === first.toLowerCase()
      ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
      : first;
  return message.replace(/\{nombre\}/gi, () => name).trim();
}

/** Chat con ese teléfono, con el mensaje ya escrito si hay uno. */
export function whatsappUrl(phone: string, text = '') {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}${text && `?text=${encodeURIComponent(text)}`}`;
}

type BoardLike = {
  stages: { id: string; count: number }[];
  contacts: { id: string; stageId: string; stageChangedAt: string }[];
};

/**
 * El tablero con los contactos ya movidos, para mostrar el cambio sin esperar
 * al servidor. Lo recién movido va primero en su nueva etapa.
 */
export function moveContactsInBoard<T extends BoardLike>(
  board: T,
  ids: readonly string[],
  stageId: string,
  now: string,
): T {
  const selected = new Set(ids);
  const moved = board.contacts.filter(
    (contact) => selected.has(contact.id) && contact.stageId !== stageId,
  );
  if (moved.length === 0) return board;

  const movedIds = new Set(moved.map((contact) => contact.id));
  const leaving = new Map<string, number>();
  for (const contact of moved) {
    leaving.set(contact.stageId, (leaving.get(contact.stageId) ?? 0) + 1);
  }

  return {
    ...board,
    stages: board.stages.map((stage) => ({
      ...stage,
      count:
        stage.count -
        (leaving.get(stage.id) ?? 0) +
        (stage.id === stageId ? moved.length : 0),
    })),
    contacts: [
      ...moved.map((contact) => ({ ...contact, stageId, stageChangedAt: now })),
      ...board.contacts.filter((contact) => !movedIds.has(contact.id)),
    ],
  };
}

/** El tablero sin esos contactos, para mostrar que se archivaron al instante. */
export function removeContactsFromBoard<
  T extends BoardLike & { total: number },
>(board: T, ids: readonly string[]): T {
  const selected = new Set(ids);
  const leaving = new Map<string, number>();
  const contacts = board.contacts.filter((contact) => {
    if (!selected.has(contact.id)) return true;
    leaving.set(contact.stageId, (leaving.get(contact.stageId) ?? 0) + 1);
    return false;
  });
  return {
    ...board,
    total: board.total - (board.contacts.length - contacts.length),
    stages: board.stages.map((stage) => ({
      ...stage,
      count: stage.count - (leaving.get(stage.id) ?? 0),
    })),
    contacts,
  };
}
