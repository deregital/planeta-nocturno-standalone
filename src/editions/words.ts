/** Las palabras que cambian según el tipo de plataforma, en minúscula. */
export type Vocabulary = {
  /** Quien trae gente a un evento: organizador, expositor. */
  organizer: string;
  organizers: string;
  /** Cómo ve un jefe la lista de los que tiene a cargo. */
  team: string;
  /** Controlar el ingreso en la puerta. */
  doorScan: string;
  /** Título de la pantalla donde se eligen los eventos a controlar. */
  doorTitle: string;
  /** Los que trajo un organizador, en el detalle de su evento. */
  sales: string;
  /** Los datos propios. */
  profile: string;
};

export const DEFAULT_WORDS: Vocabulary = {
  organizer: 'organizador',
  organizers: 'organizadores',
  team: 'organizadores',
  doorScan: 'escanear',
  doorTitle: 'escanear Tickets',
  sales: 'lista de ventas',
  profile: 'mis Datos',
};

export function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
