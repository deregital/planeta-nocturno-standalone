import {
  DEFAULT_EDITION,
  type Edition,
  EDITION_IDS,
  type EditionId,
} from '@/editions/types';
import { DEFAULT_WORDS } from '@/editions/words';

/**
 * Qué trae cada edition. Es el único lugar que las conoce a todas: el resto del
 * código pregunta por lo que la edition define, nunca por cuál es.
 */
export const EDITIONS: Record<EditionId, Edition> = {
  todo: {
    name: 'Todo',
    screensFolder: null,
    screens: [],
    ownShell: false,
    modulesOff: [],
    organizerDatabase: true,
    words: DEFAULT_WORDS,
    newEvent: {},
  },
  expo: {
    name: 'Expo',
    screensFolder: 'expo',
    screens: [
      '/organization',
      '/organization/contacts',
      '/organization/contacts/scan',
      '/organization/event/[slug]',
      '/profile',
    ],
    ownShell: true,
    modulesOff: ['workboard', 'raffles', 'folders'],
    organizerDatabase: false,
    words: {
      organizer: 'expositor',
      organizers: 'expositores',
      team: 'mi equipo',
      doorScan: 'acreditar',
      doorTitle: 'acreditar',
      sales: 'registrados',
      profile: 'perfil',
    },
    newEvent: { allowContactScan: true },
  },
  fiestas: {
    name: 'Fiestas',
    screensFolder: 'fiestas',
    screens: [],
    ownShell: false,
    modulesOff: [],
    organizerDatabase: true,
    words: DEFAULT_WORDS,
    newEvent: {},
  },
  simplificado: {
    name: 'Simplificado',
    screensFolder: 'fiestas',
    screens: [],
    ownShell: false,
    modulesOff: [],
    organizerDatabase: true,
    words: DEFAULT_WORDS,
    newEvent: {},
  },
  egresados: {
    name: 'Egresados',
    screensFolder: 'egresados',
    screens: [],
    ownShell: false,
    modulesOff: [],
    organizerDatabase: true,
    words: DEFAULT_WORDS,
    newEvent: {},
  },
};

/** Un valor vacío o desconocido se lee como la edition por defecto. */
export function parseEdition(value: string | null | undefined): EditionId {
  const id = value?.trim().toLowerCase();
  return EDITION_IDS.find((edition) => edition === id) ?? DEFAULT_EDITION;
}
