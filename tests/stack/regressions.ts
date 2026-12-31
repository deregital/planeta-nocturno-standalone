// Pruebas de regresión de los hallazgos del enjambre (tests/swarm/RESULTADOS.md)
// contra el stack simulado, llamando a los routers reales con la base local.
// Con el stack levantado (tests/stack/up.sh --reseed):
//   source tests/stack/.run/env.sh && node --import tsx \
//     --import ./tests/load/register-phone-metadata.mjs \
//     --import ./tests/stack/preload.mjs tests/stack/regressions.ts
import '@tests/load/bootstrap';

import type { ResolvedInstance } from '@/server/instance/resolve-instance';

import { createHmac, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { TRPCError } from '@trpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';

import { createDb, type Db } from '@/drizzle';

import { mapEventOrganizersToSchema } from '@/lib/event-organizers';
import { SYSTEM_ACCESS_ROLE_IDS } from '@/lib/rbac/permissions';
import { loadUserAccess } from '@/server/rbac/access';
import { appRouter } from '@/server/routers/app';
import { createManyTicketSchema } from '@/server/schemas/emitted-tickets';
import { organizerInvitationSchema } from '@/server/schemas/organizer';
import { userSchema } from '@/server/schemas/user';
import {
  lockDurationMs,
  loginLockedMinutes,
  registerFailedLogin,
  registerSuccessfulLogin,
  TENANT_LOGIN_ATTEMPTS,
} from '@/server/security/login-throttle';
import {
  getTransferAlias,
  setTransferAlias,
} from '@/server/services/paymentSettings';
import { markGroupPaid } from '@/server/services/ticketGroup';
import { createInitialRoles } from '@/server/tenancy/initial-roles';
import { applyChiefOrganizerInvitationDistribution } from '@/server/utils/chief-organizer-invitation-distribution';
import { createCallerFactory } from '@/server/trpc';
import { encryptString } from '@/server/utils/utils';

const createCaller = createCallerFactory(appRouter);
const RUN = process.env.STACK_RUN_DIR!;
const DB_URL = `${process.env.PG_BASE}/tenant_1_prueba`;
const NEXT = `http://127.0.0.1:${process.env.STACK_NEXT_PORT ?? 3100}`;

type Caller = ReturnType<typeof createCaller>;
type SeedEvent = {
  key: string;
  id: string;
  slug: string;
  ticketTypes: {
    id: string;
    name: string;
    price: number;
    maxAvailable: number;
  }[];
};

const results: { id: string; ok: boolean; detail: string }[] = [];

async function check(id: string, title: string, run: () => Promise<void>) {
  try {
    await run();
    results.push({ id, ok: true, detail: title });
    console.log(`✓ ${id} ${title}`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    results.push({ id, ok: false, detail: `${title}: ${detail}` });
    console.log(`✗ ${id} ${title}\n    ${detail}`);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Fuera de Next, el `revalidatePath` del final falla después de guardar. */
async function savedOutsideNext(mutation: Promise<unknown>) {
  await mutation.catch((error: unknown) => {
    if (!String(error).includes('static generation store missing')) throw error;
  });
}

async function rejects(promise: Promise<unknown>, code: TRPCError['code']) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof TRPCError && error.code === code) return error;
    throw new Error(
      `esperaba ${code}, salió ${error instanceof TRPCError ? error.code : String(error)}`,
    );
  }
  throw new Error(`esperaba ${code} y no falló`);
}

// Datos propios de cada corrida: los mails se cuentan por destinatario.
const RUN_ID = Date.now().toString(36);
let buyerSeq = 0;
function buyer(ticketTypeId: string, ticketGroupId: string, eventId: string) {
  buyerSeq += 1;
  return {
    fullName: `Regresión ${buyerSeq}`,
    dni: String(70_000_000 + buyerSeq),
    mail: `regresion-${RUN_ID}-${buyerSeq}@regresiones.pn.test`,
    gender: 'other',
    phoneNumber: '+5491155550000',
    instagram: '',
    birthDate: new Date('1995-06-15'),
    paidOnLocation: false,
    ticketTypeId,
    ticketGroupId,
    eventId,
  };
}

function mailsTo(address: string) {
  return readdirSync(path.join(RUN, 'mails'))
    .filter((file) => file.endsWith('.json'))
    .map(
      (file) =>
        JSON.parse(readFileSync(path.join(RUN, 'mails', file), 'utf8')) as {
          to: string | string[];
        },
    )
    .filter((mail) => [mail.to].flat().includes(address)).length;
}

/** El aviso de pago firmado, como lo manda Pluto (y el Mercado Pago simulado). */
async function paymentWebhook(
  instance: ResolvedInstance,
  ticketGroupId: string,
) {
  const body = JSON.stringify({ ticketGroupId });
  const timestamp = String(Date.now());
  const signature = createHmac(
    'sha256',
    process.env.CREDENTIALS_SIGNING_SECRET!,
  )
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const host = new URL(instance.publicUrl).host;
  const response = await fetch(`${NEXT}/api/mercadopago`, {
    method: 'POST',
    headers: {
      host,
      'x-forwarded-host': host,
      'x-forwarded-proto': 'https',
      'content-type': 'application/json',
      'x-timestamp': timestamp,
      'x-signature': `sha256=${signature}`,
    },
    body,
  });
  return response.status;
}

async function main() {
  const seed = JSON.parse(readFileSync(path.join(RUN, 'seed.json'), 'utf8'));
  const events = new Map<string, SeedEvent>(
    (seed.tenants.prueba.events as SeedEvent[]).map((event) => [
      event.key,
      event,
    ]),
  );
  const event = (key: string) => events.get(key)!;
  const type = (key: string, name: string) =>
    event(key).ticketTypes.find((t) => t.name === name)!;

  const raw = new Pool({ connectionString: DB_URL, max: 2 });
  const db: Db = createDb(DB_URL, { max: 4 });
  const control = new Pool({
    connectionString: process.env.CONTROL_DATABASE_URL,
  });
  const {
    rows: [tenant],
  } = await control.query<{ id: number; mp: string }>(
    `SELECT id, mp_access_token AS mp FROM tenants WHERE slug = 'prueba'`,
  );
  await control.end();
  const url = `https://prueba.${process.env.ROOT_DOMAIN}`;
  const instance: ResolvedInstance = {
    tenantId: tenant.id,
    slug: 'prueba',
    name: 'Prueba Producciones',
    publicUrl: url,
    siteUrl: url,
    contactEmail: 'contacto@prueba.pn.test',
    description: null,
    faviconUrl: null,
    hue: 265,
    saturation: 80,
    edition: 'todo',
    mercadoPagoAccessToken: tenant.mp,
    mercadoPagoRefreshToken: null,
    database: { name: 'tenant_1_prueba' },
  };

  const users = new Map(
    (
      await raw.query<{ id: string; name: string; role: string }>(
        'SELECT id, name, role FROM "user"',
      )
    ).rows.map((user) => [user.name, user]),
  );
  const callerFor = (username: string | null): Caller => {
    const user = username ? users.get(username)! : null;
    let access: ReturnType<typeof loadUserAccess> | undefined;
    return createCaller({
      db,
      instance,
      session: user
        ? {
            expires: new Date(Date.now() + 3_600_000).toISOString(),
            user: {
              id: user.id,
              role: user.role,
              name: user.name,
              email: `${user.name}@prueba.pn.test`,
              fullName: user.name,
              tenantSlug: 'prueba',
              emailVerified: null,
              image: null,
            },
          }
        : null,
      headers: new Headers(),
      getAccess: () =>
        user
          ? (access ??= loadUserAccess(db, user.id, 'todo'))
          : Promise.resolve(null),
    } as never);
  };
  const anon = callerFor(null);
  const admin = callerFor('admin');
  const puerta = callerFor('puerta');

  const groupExists = async (id: string) =>
    (await raw.query('SELECT 1 FROM "ticketGroup" WHERE id = $1', [id]))
      .rowCount === 1;
  const holdsQuota = async (id: string) =>
    ((
      await raw.query(
        'SELECT 1 FROM "ticketTypePerGroup" WHERE "ticketGroupId" = $1',
        [id],
      )
    ).rowCount ?? 0) > 0;
  const age = (id: string, minutes: number) =>
    raw.query(
      `UPDATE "ticketGroup" SET "createdAt" = now() - make_interval(mins => $2) WHERE id = $1`,
      [id, minutes],
    );
  const releaseHolds = (slug: string) => anon.events.getPublicBySlug(slug);
  const reserve = (key: string, name: string, amount = 1, previous?: string) =>
    anon.ticketGroup.create({
      eventId: event(key).id,
      ticketsPerType: [{ ticketTypeId: type(key, name).id, amount }],
      invitedBy: null,
      previousTicketGroupId: previous ?? null,
    });

  await check(
    'H07',
    'una reserva sin pagar se suelta a los 10 minutos',
    async () => {
      const group = await reserve('fiesta-paga', 'General');
      await age(group, 11);
      await releaseHolds(event('fiesta-paga').slug);
      assert(
        !(await groupExists(group)),
        'la reserva vencida sigue en la base',
      );
    },
  );

  await check(
    'H07',
    'volver a tocar CONTINUAR suelta la reserva anterior',
    async () => {
      const first = await reserve('fiesta-paga', 'General');
      const second = await reserve('fiesta-paga', 'General', 2, first);
      assert(
        !(await groupExists(first)),
        'la primera reserva sigue tomando cupo',
      );
      assert(await groupExists(second), 'falta la reserva nueva');
    },
  );

  await check(
    'H01',
    'una compra en Mercado Pago no se borra a los 10 minutos y un pago tardío entrega igual',
    async () => {
      const e = event('fiesta-paga');
      const general = type('fiesta-paga', 'General');
      const group = await reserve('fiesta-paga', 'General');
      const ticket = buyer(general.id, group, e.id);
      await anon.emittedTickets.createMany({ tickets: [ticket] });
      await raw.query(
        `UPDATE "ticketGroup" SET "paymentMethod" = 'MERCADO_PAGO' WHERE id = $1`,
        [group],
      );
      await age(group, 15);
      await releaseHolds(e.slug);
      assert(await holdsQuota(group), 'a los 15 min ya no retiene el cupo');
      await age(group, 45);
      await releaseHolds(e.slug);
      assert(await groupExists(group), 'a los 45 min se borró el grupo');
      assert(
        !(await holdsQuota(group)),
        'a los 45 min sigue reteniendo el cupo',
      );

      assert(
        (await paymentWebhook(instance, group)) === 200,
        'el aviso no dio 200',
      );
      const {
        rows: [after],
      } = await raw.query<{ status: string }>(
        'SELECT status FROM "ticketGroup" WHERE id = $1',
        [group],
      );
      assert(after.status === 'PAID', `quedó ${after.status}`);
      assert(await holdsQuota(group), 'el pago tardío no recuperó el cupo');
      assert(mailsTo(ticket.mail) === 1, `mails: ${mailsTo(ticket.mail)}`);
    },
  );

  await check(
    'H21',
    'un aviso de pago repetido no vuelve a mandar las entradas',
    async () => {
      const e = event('fiesta-paga');
      const general = type('fiesta-paga', 'General');
      const group = await reserve('fiesta-paga', 'General');
      const ticket = buyer(general.id, group, e.id);
      await anon.emittedTickets.createMany({ tickets: [ticket] });
      await raw.query(
        `UPDATE "ticketGroup" SET "paymentMethod" = 'MERCADO_PAGO' WHERE id = $1`,
        [group],
      );
      const statuses = await Promise.all([
        paymentWebhook(instance, group),
        paymentWebhook(instance, group),
        paymentWebhook(instance, group),
      ]);
      assert(
        statuses.every((s) => s === 200),
        `estados ${statuses.join(',')}`,
      );
      assert(mailsTo(ticket.mail) === 1, `mails: ${mailsTo(ticket.mail)}`);
      assert(
        (await markGroupPaid(db, group)) === false,
        'un cuarto aviso volvió a registrar el pago',
      );
    },
  );

  await check(
    'H01',
    'la preferencia vence y vuelve siempre a la página de la compra',
    async () => {
      const e = event('ultimas-entradas');
      const group = await reserve('ultimas-entradas', 'Anticipada');
      await anon.emittedTickets.createMany({
        tickets: [
          buyer(type('ultimas-entradas', 'Anticipada').id, group, e.id),
        ],
      });
      const initPoint = await anon.mercadoPago.createPreference({
        ticketGroupId: group,
      });
      const prefId = new URL(initPoint).searchParams.get('pref_id');
      const pref = JSON.parse(
        readFileSync(path.join(RUN, 'mp', `${prefId}.json`), 'utf8'),
      );
      assert(pref.expires === true, 'la preferencia no vence');
      const minutes =
        (new Date(pref.expiration_date_to).getTime() - Date.now()) / 60_000;
      assert(
        minutes > 15 && minutes <= 20,
        `vence en ${minutes.toFixed(1)} min`,
      );
      assert(
        pref.back_urls.failure.endsWith(`/tickets/${group}`),
        `failure va a ${pref.back_urls.failure}`,
      );
      await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [group]);
    },
  );

  await check(
    'MEDIOS',
    'el comprador elige el medio, puede cambiarlo y no queda sin medios activos',
    async () => {
      const previousAlias = await getTransferAlias(db);
      await setTransferAlias(db, 'prueba.regresion.mp');
      try {
        const options = await anon.payments.checkoutOptions();
        assert(
          options.map((o) => o.method).join(',') === 'MERCADO_PAGO,TRANSFER',
          `opciones ${options.map((o) => o.method).join(',')}`,
        );

        const e = event('fiesta-paga');
        const group = await reserve('fiesta-paga', 'General');
        await anon.emittedTickets.createMany({
          tickets: [buyer(type('fiesta-paga', 'General').id, group, e.id)],
        });
        const methodOf = async () =>
          (
            await raw.query<{ m: string | null }>(
              'SELECT "paymentMethod" AS m FROM "ticketGroup" WHERE id = $1',
              [group],
            )
          ).rows[0]?.m;

        const transfer = await anon.payments.start({
          ticketGroupId: group,
          method: 'TRANSFER',
        });
        assert(transfer.type === 'instructions', 'transferencia sin datos');
        assert((await methodOf()) === 'TRANSFER', 'no quedó en transferencia');
        const info = await anon.ticketGroup.getPendingPaymentInfo(group);
        assert(
          info?.otherPaymentMethods.some((o) => o.method === 'MERCADO_PAGO') ===
            true,
          'no ofrece pasar a Mercado Pago',
        );

        const mp = await anon.payments.start({
          ticketGroupId: group,
          method: 'MERCADO_PAGO',
        });
        assert(mp.type === 'redirect', 'Mercado Pago sin link');
        assert((await methodOf()) === 'MERCADO_PAGO', 'no pasó a Mercado Pago');

        // Una transferencia vieja no puede pasar a Mercado Pago: soltaría el
        // cupo apenas se crea la preferencia.
        await raw.query(
          `UPDATE "ticketGroup" SET "paymentMethod" = 'TRANSFER' WHERE id = $1`,
          [group],
        );
        await age(group, 41);
        const late = await anon.ticketGroup.getPendingPaymentInfo(group);
        assert(
          late?.otherPaymentMethods.length === 0,
          `ofrece ${late?.otherPaymentMethods.map((o) => o.method)}`,
        );
        await rejects(
          anon.payments.start({ ticketGroupId: group, method: 'MERCADO_PAGO' }),
          'PRECONDITION_FAILED',
        );

        // Pausada, la transferencia no se ofrece ni se puede iniciar.
        await admin.payments.setEnabled({ method: 'TRANSFER', enabled: false });
        try {
          assert(
            !(await anon.payments.checkoutOptions()).some(
              (o) => o.method === 'TRANSFER',
            ),
            'ofrece la transferencia pausada',
          );
          await rejects(
            anon.payments.start({ ticketGroupId: group, method: 'TRANSFER' }),
            'PRECONDITION_FAILED',
          );
          // Con eventos pagos, Mercado Pago queda como único activo.
          await rejects(
            admin.payments.setEnabled({
              method: 'MERCADO_PAGO',
              enabled: false,
            }),
            'PRECONDITION_FAILED',
          );
        } finally {
          await admin.payments.setEnabled({
            method: 'TRANSFER',
            enabled: true,
          });
        }
        await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [group]);
      } finally {
        await setTransferAlias(db, previousAlias);
      }
    },
  );

  await check(
    'TALO',
    'Conectar con Talo por OAuth, un CVU por compra y entrega sólo con el pago completo',
    async () => {
      const before = await admin.payments.taloConnection();
      assert(before.enabled, 'Talo no está habilitado en el stack');
      assert(before.connection === null, 'ya había una cuenta conectada');

      // Sin haber tocado "Conectar con Talo", un código ajeno no conecta.
      await rejects(
        admin.payments.completeTaloConnect({
          code: 'code-ajeno',
          referredUserId: 'prueba',
        }),
        'PRECONDITION_FAILED',
      );

      // La persona toca Conectar, autoriza en Talo y vuelve con un código.
      const authorize = async (status: 'ACTIVE' | 'PENDING') => {
        const { url: authorizeUrl } = await admin.payments.startTaloConnect();
        assert(
          authorizeUrl.startsWith(
            `${process.env.TALO_APP_URL}/authorize/${process.env.TALO_PARTNER_ID}`,
          ),
          `autoriza en ${authorizeUrl}`,
        );
        assert(
          new URL(authorizeUrl).searchParams.get('referred_user_id') ===
            'prueba',
          'no manda la plataforma en referred_user_id',
        );
        const authorized = await fetch(authorizeUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ status }).toString(),
          redirect: 'manual',
        });
        const back = new URL(authorized.headers.get('location')!);
        assert(
          back.origin + back.pathname === process.env.TALO_REDIRECT_URL,
          `Talo vuelve a ${back}`,
        );
        return back;
      };

      const back = await authorize('ACTIVE');
      const code = back.searchParams.get('code')!;

      // El callback del dominio raíz rebota a la plataforma con el código.
      const rootHost = process.env.ROOT_DOMAIN!;
      const bounce = await fetch(`${NEXT}${back.pathname}${back.search}`, {
        headers: {
          host: rootHost,
          'x-forwarded-host': rootHost,
          'x-forwarded-proto': 'https',
        },
        redirect: 'manual',
      });
      const bounced = new URL(bounce.headers.get('location') ?? 'about:blank');
      assert(
        bounce.status === 303 &&
          bounced.host === new URL(instance.publicUrl).host &&
          bounced.pathname === '/admin/settings/talo' &&
          bounced.searchParams.get('code') === code,
        `el callback va a ${bounce.status} ${bounced}`,
      );

      // Otra persona del staff no puede completar la conexión que empezó admin.
      await rejects(
        callerFor('admin2').payments.completeTaloConnect({
          code,
          referredUserId: 'prueba',
        }),
        'PRECONDITION_FAILED',
      );
      const done = await admin.payments.completeTaloConnect({
        code,
        referredUserId: 'prueba',
      });
      assert(done.status === 'ACTIVE', `estado ${done.status}`);
      const connected = await admin.payments.taloConnection();
      assert(connected.connection?.status === 'ACTIVE', 'no quedó conectada');
      const taloUser = connected.connection!.userId;

      try {
        const talo = (await anon.payments.checkoutOptions()).find(
          (o) => o.method === 'TALO',
        );
        assert(talo?.label === 'Transferencia inmediata', 'no ofrece Talo');

        const e = event('fiesta-paga');
        const group = await reserve('fiesta-paga', 'General');
        const ticket = buyer(type('fiesta-paga', 'General').id, group, e.id);
        await anon.emittedTickets.createMany({ tickets: [ticket] });

        const start = await anon.payments.start({
          ticketGroupId: group,
          method: 'TALO',
        });
        assert(
          start.type === 'instructions' && Boolean(start.cvu),
          'Talo sin CVU',
        );
        const cvu = start.type === 'instructions' ? start.cvu! : '';
        const amount = start.type === 'instructions' ? start.amount : 0;
        const payment = JSON.parse(
          readFileSync(
            path.join(
              RUN,
              'talo',
              `${encodeURIComponent(`VAR-${taloUser}-${group}`)}.json`,
            ),
            'utf8',
          ),
        );
        assert(
          payment.partner_id === process.env.TALO_PARTNER_ID,
          'el cobro no lleva el partner_id',
        );

        const again = await anon.payments.start({
          ticketGroupId: group,
          method: 'TALO',
        });
        assert(
          again.type === 'instructions' && again.cvu === cvu,
          'generó otro CVU',
        );

        const faucet = (value: number) =>
          fetch(`https://sandbox-api.talo.com.ar/cvu/${cvu}/faucet`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ amount: value }),
          }).then((r) => r.json());
        const statusOf = async () =>
          (
            await raw.query<{ status: string }>(
              'SELECT status FROM "ticketGroup" WHERE id = $1',
              [group],
            )
          ).rows[0]?.status;

        const partial = await faucet(amount - 100);
        assert(
          partial.data.payment_status === 'UNDERPAID',
          `faucet: ${JSON.stringify(partial.data)}`,
        );
        assert(partial.data.webhook?.status === 200, 'el aviso parcial falló');
        assert((await statusOf()) === 'BOOKED', 'entregó con un pago parcial');

        const rest = await faucet(100);
        assert(rest.data.payment_status === 'SUCCESS', 'no completó el pago');
        assert(rest.data.webhook?.status === 200, 'el aviso del pago falló');
        assert((await statusOf()) === 'PAID', 'no quedó pagada');
        assert(mailsTo(ticket.mail) >= 1, 'no mandó las entradas');

        const host = new URL(instance.publicUrl).host;
        const unknown = await fetch(`${NEXT}/api/payments/talo`, {
          method: 'POST',
          headers: {
            host,
            'x-forwarded-host': host,
            'x-forwarded-proto': 'https',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ paymentId: 'VAR-desconocido' }),
        });
        assert(unknown.status === 200, `aviso desconocido: ${unknown.status}`);

        await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [group]);
      } finally {
        await admin.payments.removeTaloConnection();
      }
      assert(
        !(await anon.payments.checkoutOptions()).some(
          (o) => o.method === 'TALO',
        ),
        'Talo sigue ofrecido sin conexión',
      );

      // Una cuenta que Talo todavía verifica queda conectada pero no se ofrece.
      const pendingBack = await authorize('PENDING');
      const pending = await admin.payments.completeTaloConnect({
        code: pendingBack.searchParams.get('code')!,
        referredUserId: 'prueba',
      });
      try {
        assert(pending.status === 'PENDING', `estado ${pending.status}`);
        assert(
          !(await anon.payments.checkoutOptions()).some(
            (o) => o.method === 'TALO',
          ),
          'ofrece Talo con la cuenta en verificación',
        );
      } finally {
        await admin.payments.removeTaloConnection();
      }
    },
  );

  await check(
    'TALO-DIF',
    'Talo: tolerancia, pago de menos (aceptar o devolver), de más y tardío',
    async () => {
      // Conecta Talo como lo haría la productora.
      await admin.payments
        .startTaloConnect()
        .then(async ({ url: authorizeUrl }) => {
          const authorized = await fetch(authorizeUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ status: 'ACTIVE' }).toString(),
            redirect: 'manual',
          });
          const back = new URL(authorized.headers.get('location')!);
          await admin.payments.completeTaloConnect({
            code: back.searchParams.get('code')!,
            referredUserId: 'prueba',
          });
        });
      const contact = 'contacto@prueba.pn.test';
      const e = event('fiesta-paga');

      type Talo = { cvu: string; amount: number };
      const buy = async () => {
        const group = await reserve('fiesta-paga', 'General');
        const ticket = buyer(type('fiesta-paga', 'General').id, group, e.id);
        await anon.emittedTickets.createMany({ tickets: [ticket] });
        const start = await anon.payments.start({
          ticketGroupId: group,
          method: 'TALO',
        });
        assert(start.type === 'instructions' && start.cvu, 'sin CVU');
        const talo: Talo = {
          cvu: start.type === 'instructions' ? start.cvu! : '',
          amount: start.type === 'instructions' ? start.amount : 0,
        };
        return { group, ticket, talo };
      };
      const faucet = (cvu: string, value: number) =>
        fetch(`https://sandbox-api.talo.com.ar/cvu/${cvu}/faucet`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount: value }),
        }).then((r) => r.json());
      const row = async (group: string) => {
        const { rows } = await raw.query<{
          status: string;
          details: {
            received?: number;
            issue?: string | null;
            refund?: { status: string; amount: number; type: string } | null;
          };
          total: string;
        }>(
          'SELECT status, "paymentDetails" AS details, "totalAmount" AS total FROM "ticketGroup" WHERE id = $1',
          [group],
        );
        return rows[0];
      };
      const purchaseOf = async (group: string) =>
        (await admin.ticketGroup.getPurchasesByEvent(e.id)).find(
          (purchase) => purchase.id === group,
        );

      try {
        // Tolerancia: $5 menos cuenta como completo.
        const tolerated = await buy();
        await faucet(tolerated.talo.cvu, tolerated.talo.amount - 5);
        const toleratedRow = await row(tolerated.group);
        assert(
          toleratedRow.status === 'PAID',
          'no entregó dentro de la tolerancia',
        );
        assert(
          !toleratedRow.details.issue,
          'marcó diferencia dentro de la tolerancia',
        );

        // De menos → el comprador ve cuánto falta → el organizador acepta.
        const under = await buy();
        const contactBefore = mailsTo(contact);
        const buyerBefore = mailsTo(under.ticket.mail);
        const partial = await faucet(under.talo.cvu, under.talo.amount - 1000);
        assert(
          partial.data.webhook?.status === 200,
          'falló el aviso de pago de menos',
        );
        let underRow = await row(under.group);
        assert(underRow.status === 'BOOKED', 'entregó un pago de menos');
        assert(
          underRow.details.issue === 'UNDERPAID',
          `issue ${underRow.details.issue}`,
        );
        assert(mailsTo(contact) === contactBefore + 1, 'no avisó al contacto');
        assert(
          mailsTo(under.ticket.mail) === buyerBefore + 1,
          'no avisó al comprador',
        );
        const info = await anon.ticketGroup.getPendingPaymentInfo(under.group);
        assert(
          info?.transferAccount?.received === under.talo.amount - 1000,
          'el comprador no ve lo recibido',
        );
        // Un segundo aviso igual no repite el mail al contacto.
        await faucet(under.talo.cvu, 1);
        assert(
          mailsTo(contact) === contactBefore + 1,
          'repitió el mail al contacto',
        );
        await admin.payments.taloAcceptUnderpaid({
          ticketGroupId: under.group,
        });
        underRow = await row(under.group);
        assert(underRow.status === 'PAID', 'aceptar no entregó');
        assert(
          Number(underRow.total) === under.talo.amount - 999,
          `total ${underRow.total}`,
        );

        // De menos → el organizador cancela y devuelve todo.
        const cancel = await buy();
        await faucet(cancel.talo.cvu, cancel.talo.amount - 2000);
        await admin.payments.taloRefund({ ticketGroupId: cancel.group });
        let cancelRow = await row(cancel.group);
        assert(
          cancelRow.details.refund?.type === 'FULL' &&
            cancelRow.details.refund.amount === cancel.talo.amount - 2000,
          `devolución ${JSON.stringify(cancelRow.details.refund)}`,
        );
        assert(!(await holdsQuota(cancel.group)), 'no liberó las entradas');
        await rejects(
          admin.payments.taloRefund({ ticketGroupId: cancel.group }),
          'PRECONDITION_FAILED',
        );
        // Talo no avisa cuando termina: se lee al listar las compras.
        await purchaseOf(cancel.group);
        const refunded = await purchaseOf(cancel.group);
        assert(
          refunded?.talo?.refund?.status === 'SUCCESS',
          `estado ${refunded?.talo?.refund?.status}`,
        );
        cancelRow = await row(cancel.group);
        assert(
          cancelRow.status === 'BOOKED',
          'la compra cancelada quedó pagada',
        );

        // De más → se entrega y se devuelve la diferencia.
        const over = await buy();
        await faucet(over.talo.cvu, over.talo.amount + 500);
        let overRow = await row(over.group);
        assert(overRow.status === 'PAID', 'no entregó un pago de más');
        assert(
          overRow.details.issue === 'OVERPAID',
          `issue ${overRow.details.issue}`,
        );
        await admin.payments.taloRefund({ ticketGroupId: over.group });
        overRow = await row(over.group);
        assert(
          overRow.details.refund?.type === 'PARTIAL' &&
            overRow.details.refund.amount === 500,
          `devolución ${JSON.stringify(overRow.details.refund)}`,
        );

        // Tardío con lugar: la reserva soltó el cupo pero el tipo no se
        // agotó → se entrega igual.
        const lateFits = await buy();
        await raw.query(
          'DELETE FROM "ticketTypePerGroup" WHERE "ticketGroupId" = $1',
          [lateFits.group],
        );
        await faucet(lateFits.talo.cvu, lateFits.talo.amount);
        const lateFitsRow = await row(lateFits.group);
        assert(
          lateFitsRow.status === 'PAID',
          'no entregó un pago tardío con lugar',
        );
        assert(
          await holdsQuota(lateFits.group),
          'entregó sin volver a tomar el cupo',
        );

        // Tardío sin lugar: el tipo se agotó mientras tanto → se devuelve.
        const late = await buy();
        await raw.query(
          'DELETE FROM "ticketTypePerGroup" WHERE "ticketGroupId" = $1',
          [late.group],
        );
        const generalId = type('fiesta-paga', 'General').id;
        const {
          rows: [{ max }],
        } = await raw.query<{ max: number }>(
          'SELECT "maxAvailable" AS max FROM "ticketType" WHERE id = $1',
          [generalId],
        );
        await raw.query(
          'UPDATE "ticketType" SET "maxAvailable" = (SELECT coalesce(sum(amount), 0) FROM "ticketTypePerGroup" WHERE "ticketTypeId" = $1) WHERE id = $1',
          [generalId],
        );
        const lateContact = mailsTo(contact);
        try {
          await faucet(late.talo.cvu, late.talo.amount);
        } finally {
          await raw.query(
            'UPDATE "ticketType" SET "maxAvailable" = $2 WHERE id = $1',
            [generalId, max],
          );
        }
        const lateRow = await row(late.group);
        assert(lateRow.status === 'BOOKED', 'entregó un pago tardío sin lugar');
        assert(
          lateRow.details.issue === 'LATE',
          `issue ${lateRow.details.issue}`,
        );
        assert(
          lateRow.details.refund?.type === 'FULL',
          'no pidió la devolución',
        );
        assert(
          mailsTo(contact) === lateContact + 1,
          'no avisó al contacto del tardío',
        );
        const lateInfo = await anon.ticketGroup.getPendingPaymentInfo(
          late.group,
        );
        assert(
          lateInfo?.transferAccount?.expired === true &&
            lateInfo.transferAccount.refunding === true,
          'el comprador no ve que venció y se devuelve',
        );

        for (const group of [tolerated, under, cancel, over, lateFits, late]) {
          await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [
            group.group,
          ]);
        }
      } finally {
        await admin.payments.removeTaloConnection();
      }
    },
  );

  await check(
    'PAYPAL',
    'PayPal: credenciales, cotización manual, cobro al volver o por aviso, y una orden vieja no se cobra',
    async () => {
      const host = new URL(instance.publicUrl).host;
      const asPlatform = {
        host,
        'x-forwarded-host': host,
        'x-forwarded-proto': 'https',
      };
      const offered = async () =>
        (await anon.payments.checkoutOptions()).find(
          (o) => o.method === 'PAYPAL',
        );
      const statusOf = async (id: string) =>
        (
          await raw.query<{ status: string; details: { usd?: string } | null }>(
            'SELECT status, "paymentDetails" AS details FROM "ticketGroup" WHERE id = $1',
            [id],
          )
        ).rows[0];

      const before = await admin.payments.paypalSettings();
      assert(before.clientId === null, 'ya había una cuenta de PayPal');
      assert(before.sandboxEnabled, 'el stack no habilita el sandbox');

      // Producción (sin PAYPAL_SANDBOX_ENABLED) sólo acepta credenciales Live.
      process.env.PAYPAL_SANDBOX_ENABLED = 'false';
      try {
        await rejects(
          admin.payments.savePayPalCredentials({
            clientId: process.env.PAYPAL_CLIENT_ID!,
            clientSecret: process.env.PAYPAL_CLIENT_SECRET!,
            sandbox: true,
          }),
          'BAD_REQUEST',
        );
        assert(
          !(await admin.payments.paypalSettings()).sandboxEnabled,
          'muestra el switch de sandbox en producción',
        );
      } finally {
        process.env.PAYPAL_SANDBOX_ENABLED = 'true';
      }

      await rejects(
        admin.payments.savePayPalCredentials({
          clientId: process.env.PAYPAL_CLIENT_ID!,
          clientSecret: 'secret-que-no-es-el-de-la-app',
          sandbox: true,
        }),
        'BAD_REQUEST',
      );
      const saved = await admin.payments.savePayPalCredentials({
        clientId: process.env.PAYPAL_CLIENT_ID!,
        clientSecret: process.env.PAYPAL_CLIENT_SECRET!,
        sandbox: true,
      });
      assert(saved.webhook, 'no registró el aviso en PayPal');

      try {
        // Sin cotización no se puede cobrar en dólares: no se ofrece.
        assert(!(await offered()), 'ofrece PayPal sin cotización');
        await admin.payments.setPayPalUsdRate({ usdRate: 1000 });
        assert(
          (await offered())?.usdRate === 1000,
          'no ofrece PayPal con la cotización',
        );

        // Guardar de nuevo sin el secret (misma app) lo conserva.
        await admin.payments.savePayPalCredentials({
          clientId: process.env.PAYPAL_CLIENT_ID!,
          clientSecret: null,
          sandbox: true,
        });

        const e = event('fiesta-paga');
        const startPayPal = async () => {
          const group = await reserve('fiesta-paga', 'General');
          const ticket = buyer(type('fiesta-paga', 'General').id, group, e.id);
          await anon.emittedTickets.createMany({ tickets: [ticket] });
          const start = await anon.payments.start({
            ticketGroupId: group,
            method: 'PAYPAL',
          });
          assert(start.type === 'redirect', 'PayPal no lleva a pagar');
          return {
            group,
            ticket,
            url: start.type === 'redirect' ? start.url : '',
          };
        };
        const approve = (url: string, action: 'approve' | 'approve-webhook') =>
          fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ action }).toString(),
            redirect: 'manual',
          });
        const returnFrom = async (approved: Response) => {
          const back = new URL(approved.headers.get('location')!);
          const response = await fetch(
            `${NEXT}${back.pathname}${back.search}`,
            {
              headers: asPlatform,
              redirect: 'manual',
            },
          );
          return {
            status: response.status,
            location: new URL(
              response.headers.get('location') ?? 'about:blank',
            ),
          };
        };

        // Vuelve de PayPal: se cobra en dólares y se entregan los tickets.
        const a = await startPayPal();
        const {
          rows: [{ total }],
        } = await raw.query<{ total: string }>(
          'SELECT "totalAmount" AS total FROM "ticketGroup" WHERE id = $1',
          [a.group],
        );
        const expectedUsd = (
          Math.ceil((Number(total) * 100) / 1000) / 100
        ).toFixed(2);
        assert(
          (await statusOf(a.group))?.details?.usd === expectedUsd,
          `cobra ${(await statusOf(a.group))?.details?.usd} y no ${expectedUsd}`,
        );
        const back = await returnFrom(await approve(a.url, 'approve'));
        assert(
          back.status === 303 &&
            back.location.pathname === `/tickets/${a.group}` &&
            back.location.searchParams.get('paypal') === 'paid',
          `la vuelta va a ${back.status} ${back.location}`,
        );
        assert(
          (await statusOf(a.group))?.status === 'PAID',
          'no quedó pagada al volver',
        );
        // El aviso del cobro llega después y no vuelve a mandar los tickets.
        await new Promise((resolve) => setTimeout(resolve, 1000));
        assert(
          mailsTo(a.ticket.mail) === 1,
          `mandó ${mailsTo(a.ticket.mail)} mails`,
        );

        // Aprueba y cierra PayPal sin volver: lo cobra el aviso.
        const b = await startPayPal();
        const viaWebhook = await (
          await approve(b.url, 'approve-webhook')
        ).json();
        assert(
          viaWebhook.webhooks?.[0]?.status === 200,
          `aviso: ${JSON.stringify(viaWebhook.webhooks)}`,
        );
        assert(
          (await statusOf(b.group))?.status === 'PAID',
          'el aviso no cobró la compra',
        );

        // Reintenta con otra orden: aprobar la vieja no cobra nada.
        const c = await startPayPal();
        const retry = await anon.payments.start({
          ticketGroupId: c.group,
          method: 'PAYPAL',
        });
        assert(
          retry.type === 'redirect' && retry.url !== c.url,
          'el reintento no creó otra orden',
        );
        const stale = await returnFrom(await approve(c.url, 'approve'));
        assert(
          stale.location.searchParams.get('paypal') === 'expired',
          `orden vieja: ${stale.location}`,
        );
        assert(
          (await statusOf(c.group))?.status === 'BOOKED',
          'cobró una orden vieja',
        );

        // Un aviso de una orden que PayPal no conoce no rompe nada.
        const unknown = await fetch(`${NEXT}/api/payments/paypal`, {
          method: 'POST',
          headers: { ...asPlatform, 'content-type': 'application/json' },
          body: JSON.stringify({
            event_type: 'CHECKOUT.ORDER.APPROVED',
            resource: { id: 'PPO-DESCONOCIDA' },
          }),
        });
        assert(unknown.status === 200, `aviso desconocido: ${unknown.status}`);

        for (const group of [a, b, c]) {
          await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [
            group.group,
          ]);
        }
      } finally {
        await admin.payments.removePayPal();
      }
      assert(!(await offered()), 'PayPal sigue ofrecido sin credenciales');
    },
  );

  await check(
    'BLOQUEO',
    'oculto se entra por link; bloqueado no entra nadie del público',
    async () => {
      // Oculto (isActive = false) sólo sale del listado.
      assert(
        (await anon.events.getPublicBySlug(event('borrador').slug)) !== null,
        'un evento oculto no se ve por link',
      );

      const e = event('fiesta-paga');
      const pending = await reserve('fiesta-paga', 'General');
      await raw.query('UPDATE event SET "isBlocked" = true WHERE id = $1', [
        e.id,
      ]);
      try {
        assert(
          (await anon.events.getPublicBySlug(e.slug)) === null,
          'bloqueado se ve sin sesión',
        );
        assert(
          (await admin.events.getPublicBySlug(e.slug)) === null,
          'bloqueado se ve con sesión de staff',
        );
        assert(
          (await puerta.events.getForScanBySlug(e.slug)) !== null,
          'el scanner no encuentra el evento bloqueado',
        );
        assert(
          !(await anon.events.getActive()).some((x) => x.id === e.id),
          'bloqueado sigue en el listado',
        );
        await rejects(reserve('fiesta-paga', 'General'), 'BAD_REQUEST');
        // La reserva hecha antes de bloquear no se completa.
        await rejects(
          anon.emittedTickets.createMany({
            tickets: [buyer(type('fiesta-paga', 'General').id, pending, e.id)],
          }),
          'BAD_REQUEST',
        );
        await rejects(
          anon.mercadoPago.createPreference({ ticketGroupId: pending }),
          'BAD_REQUEST',
        );

        const inv = event('egresados');
        const {
          rows: [{ code }],
        } = await raw.query<{ code: string }>(
          `SELECT code FROM "ticketXOrganizer" WHERE "eventId" = $1 AND "ticketId" IS NULL ORDER BY "shortId" LIMIT 1`,
          [inv.id],
        );
        await raw.query('UPDATE event SET "isBlocked" = true WHERE id = $1', [
          inv.id,
        ]);
        try {
          const redeemed = await anon.ticketGroup.redeemInvitation({
            eventId: inv.id,
            code,
          });
          assert(
            redeemed.status === 'event_blocked',
            `la invitación de un evento bloqueado dio ${redeemed.status}`,
          );
        } finally {
          await raw.query(
            'UPDATE event SET "isBlocked" = false WHERE id = $1',
            [inv.id],
          );
        }
      } finally {
        await raw.query('UPDATE event SET "isBlocked" = false WHERE id = $1', [
          e.id,
        ]);
        await raw.query('DELETE FROM "ticketGroup" WHERE id = $1', [pending]);
      }
    },
  );

  await check(
    'H10',
    'no se venden entradas de un evento terminado',
    async () => {
      await rejects(reserve('pasado', 'General'), 'BAD_REQUEST');
    },
  );

  await check('H06', 'events.getAll y getById no son públicos', async () => {
    await rejects(anon.events.getAll(), 'UNAUTHORIZED');
    await rejects(anon.events.getById(event('fiesta-paga').id), 'UNAUTHORIZED');
  });

  await check(
    'H03',
    'dos navegadores con el mismo link tienen su reserva y gana el primero que envía sus datos',
    async () => {
      const e = event('egresados');
      const {
        rows: [{ code }],
      } = await raw.query<{ code: string }>(
        `SELECT code FROM "ticketXOrganizer" WHERE "eventId" = $1 AND "ticketId" IS NULL ORDER BY "shortId" LIMIT 1`,
        [e.id],
      );
      const a = await anon.ticketGroup.redeemInvitation({
        eventId: e.id,
        code,
      });
      assert(a.status === 'ok', `primer canje: ${a.status}`);
      const again = await anon.ticketGroup.redeemInvitation({
        eventId: e.id,
        code,
        currentTicketGroupId: a.ticketGroupId,
      });
      assert(
        again.status === 'ok' && again.ticketGroupId === a.ticketGroupId,
        'el mismo navegador no reutilizó su reserva',
      );
      const b = await anon.ticketGroup.redeemInvitation({
        eventId: e.id,
        code,
      });
      assert(
        b.status === 'ok' && b.ticketGroupId !== a.ticketGroupId,
        'B compartió la reserva de A',
      );
      assert(
        await groupExists(a.ticketGroupId),
        'abrir el link en otro navegador le sacó la reserva a A',
      );

      // A abrió primero y B después (el código apunta a B), pero A le da a
      // Adquirir primero: createMany reclama el código y gana A.
      const invitation = type('egresados', 'Invitación');
      const holder = buyer(invitation.id, a.ticketGroupId, e.id);
      await anon.emittedTickets.createMany({
        tickets: [holder],
        invitationCode: code,
      });

      await rejects(
        anon.emittedTickets.createMany({
          tickets: [buyer(invitation.id, b.ticketGroupId, e.id)],
          invitationCode: code,
        }),
        'CONFLICT',
      );
      await rejects(
        anon.emittedTickets.createMany({
          tickets: [buyer(invitation.id, a.ticketGroupId, e.id)],
          invitationCode: code,
        }),
        'CONFLICT',
      );
      const c = await anon.ticketGroup.redeemInvitation({
        eventId: e.id,
        code,
      });
      assert(
        c.status === 'already_used',
        `canje después de usado: ${c.status}`,
      );
      const same = await anon.emittedTickets.createMany({
        tickets: [holder],
        invitationCode: code,
      });
      assert(
        same.length === 1,
        'el reintento de quien la emitió no devolvió su entrada',
      );
    },
  );

  await check(
    'RCA-24/11',
    'abrir el link mientras otro navegador emite con el mismo código no traba la compra',
    async () => {
      const e = event('egresados');
      const invitation = type('egresados', 'Invitación');
      const {
        rows: [{ code }],
      } = await raw.query<{ code: string }>(
        `SELECT code FROM "ticketXOrganizer" WHERE "eventId" = $1 AND "ticketId" IS NULL ORDER BY "shortId" LIMIT 1`,
        [e.id],
      );
      const guest = await anon.ticketGroup.redeemInvitation({
        eventId: e.id,
        code,
      });
      assert(guest.status === 'ok', `canje: ${guest.status}`);

      // Otra conexión hace lo que redeemInvitationCode: bloquea el código...
      const opener = await raw.connect();
      let insertError: unknown = null;
      try {
        await opener.query('BEGIN');
        // Menos que deadlock_timeout (1 s): si el INSERT de abajo espera un
        // lock, falla acá antes de que Postgres corte la compra y el reintento
        // de createMany lo tape.
        await opener.query(`SET LOCAL lock_timeout = '300ms'`);
        await opener.query(
          `SELECT code FROM "ticketXOrganizer" WHERE "eventId" = $1 AND code = $2 FOR UPDATE`,
          [e.id, code],
        );
        const {
          rows: [{ pid: openerPid }],
        } = await opener.query<{ pid: number }>(
          'SELECT pg_backend_pid() AS pid',
        );

        // ...mientras la invitada le da a Adquirir: bloquea su grupo y espera el código.
        const purchase = anon.emittedTickets.createMany({
          tickets: [buyer(invitation.id, guest.ticketGroupId, e.id)],
          invitationCode: code,
        });
        purchase.catch(() => {});
        let waiting = false;
        for (let i = 0; i < 50 && !waiting; i++) {
          const { rows } = await raw.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND pid <> $1
                AND wait_event_type = 'Lock' AND query ILIKE '%ticketXOrganizer%'`,
            [openerPid],
          );
          waiting = rows[0].n > 0;
          if (!waiting) await new Promise((r) => setTimeout(r, 100));
        }
        assert(waiting, 'la compra no quedó esperando el código');

        // ...y con el código tomado inserta una reserva del mismo evento. Con el
        // lock del evento en el checkout, esto cerraba el ciclo (40P01).
        try {
          await opener.query(
            `INSERT INTO "ticketGroup" (event_id, status, "amountTickets") VALUES ($1, 'BOOKED', 1)`,
            [e.id],
          );
        } catch (error) {
          insertError = error;
        }
        await opener.query('ROLLBACK');

        const tickets = await purchase;
        assert(tickets.length === 1, 'la compra no emitió la entrada');
      } finally {
        opener.release();
      }
      assert(
        !insertError,
        `abrir el link chocó con la compra: ${insertError instanceof Error ? insertError.message : String(insertError)}`,
      );
    },
  );

  await check(
    'H02/H29/H31',
    'editar el evento no borra ventas ni pisa cambios más nuevos',
    async () => {
      const e = event('fiesta-paga');
      const full = (await admin.events.getBySlug(e.slug))!;
      const base = {
        event: {
          ...full,
          startingDate: full.startingDate ? new Date(full.startingDate) : null,
          endingDate: full.endingDate ? new Date(full.endingDate) : null,
          authorizedUsers: full.eventXUsers.map((x) => ({
            id: x.user.id,
            name: x.user.name,
          })),
        },
        ticketTypes: full.ticketTypes.map((t) => ({
          ...t,
          startingDate: t.startingDate ? new Date(t.startingDate) : null,
          maxSellDate: t.maxSellDate ? new Date(t.maxSellDate) : null,
          scanLimit: t.scanLimit ? new Date(t.scanLimit) : null,
          organizers: t.ticketTypeXOrganizers.map((rel) => rel.b),
        })),
        organizersInput: mapEventOrganizersToSchema(
          full.eventXorganizers,
          'TRADITIONAL',
        ),
        questions: full.eventQuestions.map((q) => ({
          id: q.id,
          text: q.text,
          isRequired: q.isRequired,
        })),
      };
      const update = (
        overrides: Partial<typeof base>,
        expectedVersion?: number,
      ) =>
        admin.events.update({
          ...base,
          ...overrides,
          expectedVersion,
        } as never);

      const withoutGeneral = base.ticketTypes.filter(
        (t) => t.name !== 'General',
      );
      const deleteError = await rejects(
        update({ ticketTypes: withoutGeneral }, full.version),
        'BAD_REQUEST',
      );
      assert(deleteError.message.includes('General'), deleteError.message);

      const lowered = base.ticketTypes.map((t) =>
        t.name === 'General' ? { ...t, maxAvailable: 1 } : t,
      );
      await rejects(
        update({ ticketTypes: lowered }, full.version),
        'BAD_REQUEST',
      );

      await raw.query('UPDATE event SET "isActive" = false WHERE id = $1', [
        e.id,
      ]);
      let after: { version: number; isActive: boolean };
      try {
        await savedOutsideNext(update({}, full.version));
        ({
          rows: [after],
        } = await raw.query<{ version: number; isActive: boolean }>(
          'SELECT version, "isActive" FROM event WHERE id = $1',
          [e.id],
        ));
      } finally {
        await raw.query('UPDATE event SET "isActive" = true WHERE id = $1', [
          e.id,
        ]);
      }
      assert(after.version === full.version + 1, `versión ${after.version}`);
      assert(after.isActive === false, 'guardar reactivó el evento');
      await rejects(update({}, full.version), 'CONFLICT');
    },
  );

  await check(
    'H04/H05/H08/H22',
    'la emisión manual respeta cupo, cobro e ingreso',
    async () => {
      const e = event('fiesta-paga');
      const vip = type('fiesta-paga', 'VIP');
      const manual = (extra: Record<string, unknown>) => {
        const ticket = buyer(vip.id, '', e.id);
        return admin.emittedTickets.create({
          fullName: ticket.fullName,
          dni: ticket.dni,
          mail: ticket.mail,
          gender: 'female',
          phoneNumber: ticket.phoneNumber,
          birthDate: ticket.birthDate,
          eventId: e.id,
          ticketTypeId: vip.id,
          paidOnLocation: true,
          ...extra,
        });
      };
      const paid = await manual({});
      const {
        rows: [paidGroup],
      } = await raw.query<{
        status: string;
        method: string;
        total: string;
        scanned: boolean;
      }>(
        `SELECT g.status, g."paymentMethod" AS method, g."totalAmount" AS total, t.scanned
       FROM "emittedTicket" t JOIN "ticketGroup" g ON g.id = t."ticketGroupId" WHERE t.id = $1`,
        [paid.id],
      );
      assert(!paidGroup.scanned, 'nació escaneada');
      assert(
        paidGroup.status === 'PAID' && paidGroup.method === 'ON_SITE',
        `${paidGroup.status} ${paidGroup.method}`,
      );
      assert(Number(paidGroup.total) === vip.price, `total ${paidGroup.total}`);

      const unpaid = await manual({ paidOnLocation: false });
      await age(unpaid.ticketGroupId, 30);
      await releaseHolds(e.slug);
      assert(
        await groupExists(unpaid.ticketGroupId),
        'la no cobrada se borró sola',
      );

      const entered = await manual({ alreadyEntered: true });
      const {
        rows: [enteredRow],
      } = await raw.query<{ scanned: boolean }>(
        'SELECT scanned FROM "emittedTicket" WHERE id = $1',
        [entered.id],
      );
      assert(enteredRow.scanned, "'Ya ingresó' no la marcó");

      const mesa = type('fiesta-paga', 'Mesa 6 personas');
      const {
        rows: [{ taken }],
      } = await raw.query<{ taken: number }>(
        `SELECT coalesce(sum(amount), 0)::int AS taken FROM "ticketTypePerGroup" WHERE "ticketTypeId" = $1`,
        [mesa.id],
      );
      await raw.query(
        'UPDATE "ticketType" SET "maxAvailable" = $2 WHERE id = $1',
        [mesa.id, taken],
      );
      try {
        await rejects(manual({ ticketTypeId: mesa.id }), 'CONFLICT');
        await manual({ ticketTypeId: mesa.id, allowOverQuota: true });
      } finally {
        await raw.query(
          'UPDATE "ticketType" SET "maxAvailable" = $2 WHERE id = $1',
          [mesa.id, mesa.maxAvailable],
        );
      }
    },
  );

  await check(
    'H12/H45',
    'el scanner avisa fuera de horario sin quemar la entrada',
    async () => {
      const later = event('mas-tarde');
      const group = await reserve('mas-tarde', 'General');
      const [ticket] = await anon.emittedTickets.createMany({
        tickets: [buyer(type('mas-tarde', 'General').id, group, later.id)],
      });
      await raw.query(
        `UPDATE "ticketGroup" SET status = 'FREE' WHERE id = $1`,
        [group],
      );
      const barcode = encryptString(ticket.id);
      const early = await puerta.emittedTickets.scan({
        barcode,
        eventIds: [later.id],
      });
      assert(early.status === 'too-early', `salió ${early.status}`);
      const {
        rows: [row],
      } = await raw.query<{ scanned: boolean }>(
        'SELECT scanned FROM "emittedTicket" WHERE id = $1',
        [ticket.id],
      );
      assert(!row.scanned, 'quedó marcada como usada');
      const forced = await puerta.emittedTickets.scan({
        barcode,
        eventIds: [later.id],
        force: true,
      });
      assert(
        forced.status === 'success',
        `con 'Dejar pasar igual' salió ${forced.status}`,
      );

      const other = await puerta.emittedTickets.scan({
        barcode,
        eventIds: [event('en-curso').id],
      });
      assert(other.text === 'Entrada de otro evento', other.text);
    },
  );

  await check(
    'H17',
    'compartir un código que ya no es propio da NOT_FOUND',
    async () => {
      const e = event('egresados');
      const {
        rows: [{ code }],
      } = await raw.query<{ code: string }>(
        `SELECT x.code FROM "ticketXOrganizer" x JOIN "user" u ON u.id = x."organizerId"
       WHERE x."eventId" = $1 AND u.name = 'jefe' AND x."ticketId" IS NULL LIMIT 1`,
        [e.id],
      );
      await rejects(
        callerFor('orga3').organizer.setCodeShared({
          eventId: e.id,
          code,
          shared: true,
        }),
        'NOT_FOUND',
      );
    },
  );

  await check('H28', 'el reparto sólo acepta cantidades enteras', async () => {
    const result = organizerInvitationSchema.shape.ticketAmount.safeParse(2.5);
    assert(!result.success, 'aceptó 2.5');
  });

  await check(
    'H35',
    'el login se frena después de 5 intentos fallidos',
    async () => {
      const username = 'regresion-throttle';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await registerFailedLogin(db, TENANT_LOGIN_ATTEMPTS, username);
      }
      assert(
        (await loginLockedMinutes(db, TENANT_LOGIN_ATTEMPTS, username)) >= 1,
        'no se bloqueó',
      );
      await registerSuccessfulLogin(db, TENANT_LOGIN_ATTEMPTS, username);
      assert(
        (await loginLockedMinutes(db, TENANT_LOGIN_ATTEMPTS, username)) === 0,
        'no se liberó',
      );
    },
  );

  await check(
    'H35',
    'la espera crece de 1 a 15 minutos y las contraseñas nuevas piden 8 caracteres',
    async () => {
      const minutes = [5, 6, 7, 8, 9, 20].map(
        (failures) => lockDurationMs(failures) / 60_000,
      );
      assert(
        minutes.join(',') === '1,2,4,8,15,15',
        `esperas: ${minutes.join(', ')}`,
      );
      assert(lockDurationMs(4) === 0, 'frena antes del quinto intento');
      assert(
        !userSchema.shape.password.safeParse('abcd1234'.slice(0, 7)).success,
        'aceptó una contraseña de 7 caracteres',
      );
      assert(
        userSchema.shape.password.safeParse('abcd1234').success,
        'rechazó una contraseña de 8 caracteres',
      );
    },
  );

  await check(
    'H24/H47',
    'un nombre de puros espacios no pasa y el mail se guarda en minúsculas',
    async () => {
      const ticket = buyer(
        type('gratis', 'Entrada libre').id,
        '',
        event('gratis').id,
      );
      const spaces = createManyTicketSchema.safeParse([
        { ...ticket, fullName: '     ', ticketGroupId: event('gratis').id },
      ]);
      assert(!spaces.success, 'aceptó un nombre de espacios');
      const upper = createManyTicketSchema.safeParse([
        {
          ...ticket,
          mail: ' Martin.Prueba@Gmail.COM ',
          ticketGroupId: event('gratis').id,
        },
      ]);
      assert(upper.success, 'rechazó un mail válido en mayúsculas');
      assert(
        upper.data[0].mail === 'martin.prueba@gmail.com',
        `guardaría ${upper.data[0].mail}`,
      );
    },
  );

  // Último: mueve códigos del jefe y los devuelve, sin dejar nada distinto.
  await check(
    'R01',
    'redistribuir invitaciones no hace una query por ticket',
    async () => {
      const e = event('egresados');
      const jefe = users.get('jefe')!.id;
      const orga1 = users.get('orga1')!.id;
      const amounts = async () =>
        new Map(
          (
            await raw.query<{ id: string; n: number }>(
              `SELECT "organizerId" AS id, count(*)::int AS n FROM "ticketXOrganizer"
               WHERE "eventId" = $1 GROUP BY 1`,
              [e.id],
            )
          ).rows.map((row) => [row.id, row.n]),
        );
      const {
        rows: [{ free }],
      } = await raw.query<{ free: number }>(
        `SELECT count(*)::int AS free FROM "ticketXOrganizer"
         WHERE "eventId" = $1 AND "organizerId" = $2 AND "ticketId" IS NULL`,
        [e.id, jefe],
      );
      assert(free >= 20, `el jefe tiene sólo ${free} códigos libres`);
      const before = await amounts();
      // Un stack usado a mano puede tener el cupo distinto de los códigos, y
      // así el reparto se rechaza antes de mover nada: se alinea y se restaura.
      const { rows: assigned } = await raw.query<{
        id: string;
        amount: number | null;
      }>(
        `SELECT "organizerId" AS id, "ticketAmount" AS amount FROM "eventXOrganizer"
         WHERE "eventId" = $1 AND "organizerId" = ANY($2)`,
        [e.id, [jefe, orga1]],
      );
      const setAssigned = async (id: string, amount: number | null) =>
        raw.query(
          `UPDATE "eventXOrganizer" SET "ticketAmount" = $3
           WHERE "eventId" = $1 AND "organizerId" = $2`,
          [e.id, id, amount],
        );
      for (const id of [jefe, orga1]) await setAssigned(id, before.get(id)!);
      // Canjear un código ya deja su grupo con uno de más: se compara contra cómo estaba.
      const groupDrift = async () =>
        new Map(
          (
            await raw.query<{ id: string; drift: number }>(
              `SELECT g.id, g."amountTickets" - count(t.code)::int AS drift
               FROM "ticketGroup" g LEFT JOIN "ticketXOrganizer" t ON t."ticketGroupId" = g.id
               WHERE g.event_id = $1 GROUP BY g.id`,
              [e.id],
            )
          ).rows.map((row) => [row.id, row.drift]),
        );
      const driftBefore = await groupDrift();

      // De a uno eran ~1000 queries para 1000 tickets: con Neon, más de 30 s
      // con los tickets bloqueados, y a veces la función se cortaba a la mitad.
      const proto = Client.prototype as unknown as {
        query: (...args: unknown[]) => unknown;
      };
      const original = proto.query;
      let queries = 0;
      proto.query = function (this: unknown, ...args: unknown[]) {
        queries += 1;
        return original.apply(this, args);
      };
      const distribute = (chief: number, sub: number) =>
        applyChiefOrganizerInvitationDistribution(db, {
          chiefOrganizerId: jefe,
          eventId: e.id,
          organizersInput: [
            { id: jefe, ticketAmount: chief, type: 'INVITATION' },
            { id: orga1, ticketAmount: sub, type: 'INVITATION' },
          ] as Parameters<
            typeof applyChiefOrganizerInvitationDistribution
          >[1]['organizersInput'],
        });
      const chiefTotal = before.get(jefe)!;
      const subTotal = before.get(orga1)!;
      let there = 0;
      let back = 0;
      try {
        await distribute(chiefTotal - free, subTotal + free);
        there = queries;
        queries = 0;
        const moved = await amounts();
        assert(
          moved.get(orga1) === subTotal + free,
          `orga1 quedó con ${moved.get(orga1)}`,
        );
        await distribute(chiefTotal, subTotal);
        back = queries;
      } finally {
        proto.query = original;
        for (const row of assigned) await setAssigned(row.id, row.amount);
      }

      assert(
        there < 40 && back < 40,
        `mover ${free} códigos hizo ${there} y ${back} queries`,
      );
      const after = await amounts();
      assert(
        after.get(jefe) === chiefTotal && after.get(orga1) === subTotal,
        `quedó jefe ${after.get(jefe)} y orga1 ${after.get(orga1)}`,
      );
      const driftAfter = await groupDrift();
      const changed = [
        ...new Set([...driftBefore.keys(), ...driftAfter.keys()]),
      ].filter(
        (id) => (driftBefore.get(id) ?? 0) !== (driftAfter.get(id) ?? 0),
      );
      assert(
        changed.length === 0,
        `${changed.length} grupos quedaron con otra cantidad que sus códigos: ${changed.map((id) => `${id.slice(0, 4)} ${driftBefore.get(id)}→${driftAfter.get(id)}`).join(', ')}`,
      );
    },
  );

  await check(
    'ROL-ORGA',
    'un permiso nuevo en el rol Organizador no deja al jefe sin crear ni editar organizadores',
    async () => {
      // El admin le suma al rol Organizador un permiso que el jefe no tiene.
      const ORGANIZER_ROLE = SYSTEM_ACCESS_ROLE_IDS.ORGANIZER;
      const extra = 'tickets:raffle';
      const { rowCount: added } = await raw.query(
        `INSERT INTO "accessRolePermission" ("roleId", permission)
         SELECT $1, $2 WHERE NOT EXISTS (
           SELECT 1 FROM "accessRolePermission" WHERE "roleId" = $1 AND permission = $2)`,
        [ORGANIZER_ROLE, extra],
      );
      const jefeId = users.get('jefe')!.id;
      const name = `rol-orga-${Date.now()}`;
      try {
        const jefe = callerFor('jefe');
        const jefeAccess = await loadUserAccess(db, jefeId, 'todo');
        assert(
          !jefeAccess?.permissions.includes(extra),
          `el jefe del seed ya tiene ${extra}: la prueba no prueba nada`,
        );

        const assignable = await jefe.accessRole.getAssignable({
          kind: 'organizer',
        });
        assert(
          assignable.some((role) => role.id === ORGANIZER_ROLE),
          'el rol Organizador no aparece para elegir',
        );

        const created = await jefe.user.create({
          name,
          password: 'abcd1234',
          email: `${name}@prueba.pn.test`,
          fullName: 'Rol Orga',
          role: 'ORGANIZER',
          gender: 'male',
          phoneNumber: '+5491122334455',
          dni: String(Date.now()).slice(-8),
          birthDate: '1995-05-05',
          instagram: null,
          chiefOrganizerId: null,
          accessRoleId: null,
        } as never);
        assert(
          created.chiefOrganizerId === jefeId,
          'el organizador nuevo no quedó en el equipo del jefe',
        );

        await savedOutsideNext(
          jefe.user.update({
            id: created.id,
            name,
            email: `${name}@prueba.pn.test`,
            fullName: 'Rol Orga Editado',
            role: 'ORGANIZER',
            gender: 'male',
            phoneNumber: '+5491122334455',
            dni: created.dni,
            birthDate: '1995-05-05',
            instagram: null,
            accessRoleId: ORGANIZER_ROLE,
          } as never),
        );
        const {
          rows: [edited],
        } = await raw.query<{ fullName: string }>(
          'SELECT "fullName" FROM "user" WHERE id = $1',
          [created.id],
        );
        assert(
          edited?.fullName === 'Rol Orga Editado',
          'la edición del organizador no se guardó',
        );
      } finally {
        await raw.query('DELETE FROM "user" WHERE name = $1', [name]);
        if (added) {
          await raw.query(
            `DELETE FROM "accessRolePermission" WHERE "roleId" = $1 AND permission = $2`,
            [ORGANIZER_ROLE, extra],
          );
        }
      }
    },
  );

  await check(
    'ROLES-INICIALES',
    'los roles de plataforma se crean con sus permisos y saltean nombres que ya existen',
    async () => {
      const name = `Rol ${randomUUID().slice(0, 8)}`;
      const [{ name: adminName }] = (
        await raw.query<{ name: string }>(
          'select name from "accessRole" where id = $1',
          [SYSTEM_ACCESS_ROLE_IDS.ADMIN],
        )
      ).rows;

      try {
        const { skipped } = await createInitialRoles(drizzle(raw), [
          {
            name,
            description: 'creado al dar de alta la plataforma',
            // Sin su padre y con una clave que no existe: se completa y se ignora.
            permissions: ['events:statistics', 'no:existe'],
          },
          { name: adminName, description: null, permissions: [] },
        ]);
        assert(
          skipped.length === 1 && skipped[0] === adminName,
          `no salteó el rol de sistema: ${JSON.stringify(skipped)}`,
        );

        const { rows } = await raw.query<{ permission: string }>(
          `select p.permission from "accessRolePermission" p
             join "accessRole" r on r.id = p."roleId"
            where r.name = $1 order by 1`,
          [name],
        );
        const permissions = rows.map((row) => row.permission);
        assert(
          JSON.stringify(permissions) ===
            JSON.stringify(['events:read', 'events:statistics']),
          `permisos inesperados: ${permissions.join(', ')}`,
        );
      } finally {
        await raw.query('delete from "accessRole" where name = $1', [name]);
      }
    },
  );

  await raw.end();
  await db.$client.end();

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} bien`);
  process.exit(failed.length ? 1 : 0);
}

void main();
