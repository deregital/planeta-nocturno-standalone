import { type inferRouterInputs, type inferRouterOutputs } from '@trpc/server';

import { accessRoleRouter } from '@/server/routers/access-role';
import { emittedTicketsRouter } from '@/server/routers/emitted-tickets';
import { eventCategoriesRouter } from '@/server/routers/event-categories';
import { eventFolderRouter } from '@/server/routers/event-folder';
import { eventsRouter } from '@/server/routers/events';
import { featureRouter } from '@/server/routers/feature';
import { locationRouter } from '@/server/routers/location';
import { mailRouter } from '@/server/routers/mail';
import { marketingRouter } from '@/server/routers/marketing';
import { mercadoPagoRouter } from '@/server/routers/mercado-pago';
import { paymentsRouter } from '@/server/routers/payments';
import { organizerRouter } from '@/server/routers/organizer';
import { contactsRouter } from '@/server/routers/contacts';
import { scannerRouter } from '@/server/routers/scanner';
import { statisticsRouter } from '@/server/routers/statistics';
import { tagRouter } from '@/server/routers/tag';
import { ticketGroupRouter } from '@/server/routers/ticket-group';
import { userRouter } from '@/server/routers/user';
import { withdrawalRouter } from '@/server/routers/withdrawal';
import { router } from '@/server/trpc';

export const appRouter = router({
  events: eventsRouter,
  ticketGroup: ticketGroupRouter,
  emittedTickets: emittedTicketsRouter,
  mercadoPago: mercadoPagoRouter,
  payments: paymentsRouter,
  mail: mailRouter,
  location: locationRouter,
  eventCategory: eventCategoriesRouter,
  statistics: statisticsRouter,
  user: userRouter,
  feature: featureRouter,
  organizer: organizerRouter,
  eventFolder: eventFolderRouter,
  tag: tagRouter,
  accessRole: accessRoleRouter,
  scanner: scannerRouter,
  contacts: contactsRouter,
  withdrawal: withdrawalRouter,
  marketing: marketingRouter,
});

export type AppRouter = typeof appRouter;
export type RouterOutputs = inferRouterOutputs<AppRouter>;
export type RouterInputs = inferRouterInputs<AppRouter>;
