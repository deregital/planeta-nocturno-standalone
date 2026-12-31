import { type inferRouterOutputs, initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import { z, ZodError } from 'zod';

import { isTenantSessionValid } from '@/lib/auth/session-tenant';
import {
  hasAnyPermission,
  hasPermission,
  type TenantPermission,
} from '@/lib/rbac/permissions';
import { getSessionForInstance } from '@/server/auth';
import { resolveRequestContext } from '@/server/instance/resolve-request-context';
import { loadUserAccess, type UserAccess } from '@/server/rbac/access';
import { type appRouter } from '@/server/routers/app';

export function handleError(error: {
  message: string[];
  statusCode: number;
  error: string;
}): TRPCError | undefined {
  const { message, statusCode, error: cause } = error;

  const messageString = Array.isArray(message) ? message[0] : message;
  const errorCode = statusCode as
    200 | 400 | 401 | 403 | 404 | 408 | 409 | 412 | 413 | 405 | 499 | 500;

  if (errorCode === 200) {
    return;
  }

  const errorFromStatusCode = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    408: 'TIMEOUT',
    409: 'CONFLICT',
    412: 'PRECONDITION_FAILED',
    413: 'PAYLOAD_TOO_LARGE',
    405: 'METHOD_NOT_SUPPORTED',
    499: 'CLIENT_CLOSED_REQUEST',
    500: 'INTERNAL_SERVER_ERROR',
  } as const;

  const code =
    errorFromStatusCode[errorCode] || ('INTERNAL_SERVER_ERROR' as const);

  return new TRPCError({
    code,
    message: messageString,
    cause,
  });
}

export const createTRPCContext = async (opts: { headers: Headers }) => {
  const requestContext = await resolveRequestContext(opts.headers);
  const session = await getSessionForInstance(requestContext.instance.slug);

  let accessPromise: Promise<UserAccess | null> | undefined;
  const getAccess = () => {
    if (!session?.user || session.user.role === 'CONTROL_ADMIN') {
      return Promise.resolve(null);
    }
    accessPromise ??= loadUserAccess(
      requestContext.db,
      session.user.id,
      requestContext.instance.edition,
    );
    return accessPromise;
  };

  return {
    session,
    ...requestContext,
    ...opts,
    getAccess,
  };
};

/** Errores de la base (drizzle): traen la consulta, nombres de tablas e ids. */
function isDatabaseError(error: { message: string; cause?: unknown }) {
  return (
    error.message.startsWith('Failed query') ||
    (error.cause instanceof Error &&
      error.cause.message.startsWith('Failed query'))
  );
}

const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    // El toast le mostraba al usuario la consulta SQL con sus parámetros.
    if (isDatabaseError(error)) {
      return {
        ...shape,
        message: 'Ocurrió un error inesperado. Intentá de nuevo.',
        data: { ...shape.data, stack: undefined, zodError: null },
      };
    }

    const data: Record<string, unknown> = {
      ...shape.data,
      zodError:
        error.cause instanceof ZodError ? z.treeifyError(error.cause) : null,
    };

    // Si el cause tiene una propiedad errors, extraerla directamente
    if (error.cause && !(error.cause instanceof ZodError)) {
      const cause = error.cause as unknown;
      if (
        typeof cause === 'object' &&
        cause !== null &&
        'errors' in cause &&
        Array.isArray(cause.errors)
      ) {
        // Extraer los errores directamente al data
        data.errors = cause.errors;
      }
      // También incluir el cause completo por si acaso
      try {
        data.cause = superjson.deserialize(superjson.serialize(error.cause));
      } catch {
        data.cause = error.cause;
      }
    }

    return {
      ...shape,
      data,
    };
  },
});

export const FORBIDDEN_MESSAGE = 'No tenés permiso para realizar esta acción';

export function forbidden(message = FORBIDDEN_MESSAGE) {
  return new TRPCError({ code: 'FORBIDDEN', message });
}

/** Usuario autenticado de la plataforma, con sus permisos resueltos. */
export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  const session = ctx.session;

  if (!session || !session.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }

  if (session.user.role === 'CONTROL_ADMIN') {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }

  if (!isTenantSessionValid(session, ctx.instance.slug)) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }

  const access = await ctx.getAccess();
  if (!access) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }

  const can = (permission: TenantPermission) =>
    hasPermission(access.permissions, permission);
  const canAny = (permissions: readonly TenantPermission[]) =>
    hasAnyPermission(access.permissions, permissions);

  return next({
    ctx: {
      ...ctx,
      session: { ...session, user: session.user },
      access,
      can,
      canAny,
      /** Lanza FORBIDDEN si falta el permiso. */
      require: (permission: TenantPermission) => {
        if (!can(permission)) throw forbidden();
      },
    },
  });
});

/** Exige todos los permisos indicados. */
export function permissionProcedure(...permissions: TenantPermission[]) {
  return protectedProcedure.use(({ ctx, next }) => {
    if (!permissions.every((permission) => ctx.can(permission))) {
      throw forbidden();
    }
    return next();
  });
}

/** Exige al menos uno de los permisos indicados. */
export function anyPermissionProcedure(
  permissions: readonly TenantPermission[],
) {
  return protectedProcedure.use(({ ctx, next }) => {
    if (!ctx.canAny(permissions)) throw forbidden();
    return next();
  });
}

export const router = t.router;
export const publicProcedure = t.procedure;
export const createCallerFactory = t.createCallerFactory;

export type RouterOutput = inferRouterOutputs<typeof appRouter>;
