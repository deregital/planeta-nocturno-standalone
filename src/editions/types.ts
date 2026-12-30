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
  /** Si un organizador ve "Base de datos" con las personas que trajo. */
  organizerDatabase: boolean;
};
