import {
  ORGANIZER_CODE_QUERY_PARAM,
  TICKET_TYPE_SLUG_QUERY_PARAM,
} from '@/server/utils/constants';

/** El link de un organizador: lo que se saque desde ahí queda a su nombre. */
export function organizerEventUrl({
  origin,
  eventSlug,
  code,
  ticketTypeSlugs,
}: {
  origin: string;
  eventSlug: string;
  code: string | null | undefined;
  /** Los tipos de ticket que tiene asignados; vacío, todos los públicos. */
  ticketTypeSlugs: string[];
}) {
  const tickets =
    ticketTypeSlugs.length > 0
      ? `&${TICKET_TYPE_SLUG_QUERY_PARAM}=${ticketTypeSlugs.join(',')}`
      : '';
  return `${origin}/event/${eventSlug}?${ORGANIZER_CODE_QUERY_PARAM}=${code}${tickets}`;
}
