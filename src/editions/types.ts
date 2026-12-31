import type { Vocabulary } from '@/editions/words';
import type { ModuleId } from '@/lib/rbac/modules';

/** Las ediciones que existen. Los ids se guardan en la base de control. */
export const EDITION_IDS = [
  'todo',
  'expo',
  'fiestas',
  'simplificado',
  'egresados',
] as const;

export type EditionId = (typeof EDITION_IDS)[number];

export const DEFAULT_EDITION: EditionId = 'todo';

export type Edition = {
  /** Nombre que ve quien administra las plataformas. */
  name: string;
  /**
   * Carpeta de `src/app/**\/ed/` con sus pantallas. Dos ediciones pueden
   * compartirla. `null`: usa las pantallas de siempre.
   */
  screensFolder: EditionId | null;
  /**
   * Rutas públicas con pantalla propia, escritas como en `src/app`
   * (`/organization/contacts`, `/event/[slug]`). El resto usa la de siempre.
   */
  screens: readonly string[];
  /**
   * Si tiene armazón propio en el panel (`src/editions/shells.tsx`). Si no, usa
   * la barra y el menú de siempre.
   */
  ownShell: boolean;
  /**
   * Módulos que no usa: no están en el menú, por URL ni en la API. Los roles
   * guardan sus permisos, así que al cambiar de edition reaparecen.
   */
  modulesOff: readonly ModuleId[];
  /** Si un organizador ve "Base de datos" con las personas que trajo. */
  organizerDatabase: boolean;
  words: Vocabulary;
  /** Lo que arranca distinto al crear un evento. Se puede cambiar en el alta. */
  newEvent: { allowContactScan?: boolean };
};
