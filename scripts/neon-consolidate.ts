/**
 * Mudanza de las bases de una plataforma a otro proyecto de Neon (el
 * compartido), una plataforma por vez y fuera de noches de evento.
 *
 *   npm run neon:consolidate -- <comando> --plan <archivo.json> [opciones]
 *
 * Ejemplo (plataforma con productoras; sin --tenant-prefix, una sola base):
 *   npm run neon:consolidate -- plan --platform zona-norte-tickets --main neondb \
 *     --main-target control_zonanorte --tenant-prefix zn_ --out zn.json
 *
 * Después de copy se cambian en Vercel las variables que imprime y se
 * redespliega; el origen queda en sólo lectura como vuelta atrás.
 *
 * Comandos, en el orden en que se usan:
 *   plan      arma el archivo con las bases a mudar y su nombre nuevo
 *   check     revisa todo sin cambiar nada (origen, destino, versiones)
 *   freeze    deja el origen en sólo lectura y corta sus conexiones: empieza el corte
 *   copy      crea las bases en el destino, copia, renombra en la base de control y verifica
 *   verify    vuelve a comparar filas por tabla y secuencias entre origen y destino
 *   unfreeze  saca el sólo lectura del origen (vuelta atrás)
 *   drop-target --confirm <plataforma>
 *             borra del destino las bases del plan, para reintentar una copia
 *             fallida. Nunca después de cambiar las variables en Vercel.
 *
 * Variables (direcciones directas, sin "-pooler"; el nombre de base no importa):
 *   SOURCE_DATABASE_URL   proyecto de origen
 *   TARGET_DATABASE_URL   proyecto de destino
 *   TARGET_NEON_API_KEY, TARGET_NEON_PROJECT_NAME
 *                         crean las bases por la API de Neon, como la app; sin
 *                         ellas se crean con CREATE DATABASE (sólo para pruebas)
 *   TARGET_NEON_BRANCH_ID rama del destino (para el ensayo); por defecto la principal
 *   PG_BIN                carpeta de pg_dump/pg_restore si no están en el PATH
 */
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from 'pg';

type DatabaseRole = 'control' | 'tenant' | 'single';

type PlannedDatabase = {
  source: string;
  target: string;
  role: DatabaseRole;
};

type Plan = {
  platform: string;
  databases: PlannedDatabase[];
};

const NEON_API_URL = 'https://console.neon.tech/api/v2';
const NEON_DATABASE_OWNER = 'neondb_owner';
const MAX_DATABASE_NAME = 63;
const DATABASE_NAME_PATTERN = /^[a-z_][a-z0-9_]*$/;

// ── Argumentos y variables ───────────────────────────────────────────────────

function parseArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const options = new Map<string, string | true>();
  for (let index = 0; index < rest.length; index++) {
    const key = rest[index];
    if (!key.startsWith('--')) throw new Error(`Argumento inesperado: ${key}`);
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) {
      options.set(key.slice(2), true);
    } else {
      options.set(key.slice(2), next);
      index++;
    }
  }
  return { command, options };
}

function option(options: Map<string, string | true>, name: string) {
  const value = options.get(name);
  return typeof value === 'string' ? value : undefined;
}

function requiredOption(options: Map<string, string | true>, name: string) {
  const value = option(options, name);
  if (!value) throw new Error(`Falta --${name}`);
  return value;
}

function directUrl(name: 'SOURCE_DATABASE_URL' | 'TARGET_DATABASE_URL') {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name}`);
  const url = new URL(value);
  if (url.hostname.includes('-pooler')) {
    throw new Error(
      `${name} pasa por el pooler: usá la dirección directa (sin "-pooler"), que pg_dump y los ALTER DATABASE necesitan`,
    );
  }
  return url;
}

function urlFor(base: URL, database: string) {
  const url = new URL(base);
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.toString();
}

function maskedUrl(value: string) {
  const url = new URL(value);
  if (url.password) url.password = '***';
  return url.toString();
}

function pooledUrl(value: string) {
  const url = new URL(value);
  const [endpoint, ...domain] = url.hostname.split('.');
  if (endpoint.startsWith('ep-') && !endpoint.endsWith('-pooler')) {
    url.hostname = [`${endpoint}-pooler`, ...domain].join('.');
  }
  return url.toString();
}

function quoteIdent(name: string) {
  return `"${name.replaceAll('"', '""')}"`;
}

async function withClient<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
) {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// ── Plan ─────────────────────────────────────────────────────────────────────

async function readPlan(file: string): Promise<Plan> {
  const plan = JSON.parse(await readFile(file, 'utf8')) as Plan;
  validatePlan(plan);
  return plan;
}

function validatePlan(plan: Plan) {
  if (!plan.platform) throw new Error('El plan no tiene "platform"');
  if (!Array.isArray(plan.databases) || plan.databases.length === 0) {
    throw new Error('El plan no tiene bases');
  }
  const targets = new Set<string>();
  const sources = new Set<string>();
  for (const database of plan.databases) {
    for (const name of [database.source, database.target]) {
      if (
        !DATABASE_NAME_PATTERN.test(name) ||
        name.length > MAX_DATABASE_NAME
      ) {
        throw new Error(`Nombre de base inválido en el plan: ${name}`);
      }
    }
    if (!['control', 'tenant', 'single'].includes(database.role)) {
      throw new Error(`Rol inválido para ${database.source}: ${database.role}`);
    }
    if (targets.has(database.target)) {
      throw new Error(`Dos bases van al mismo destino: ${database.target}`);
    }
    if (sources.has(database.source)) {
      throw new Error(`La base ${database.source} figura dos veces`);
    }
    targets.add(database.target);
    sources.add(database.source);
  }
  const controls = plan.databases.filter((d) => d.role === 'control').length;
  const tenants = plan.databases.filter((d) => d.role === 'tenant').length;
  if (controls > 1) throw new Error('El plan tiene más de una base de control');
  if (tenants > 0 && controls === 0) {
    throw new Error('Hay bases de productoras sin base de control');
  }
}

/**
 * Arma el plan leyendo el origen. Con --tenant-prefix, --main es la base de
 * control y se suman las bases de todas las productoras que figuran en ella
 * (también las suspendidas o borradas cuya base sigue existiendo).
 */
async function commandPlan(options: Map<string, string | true>) {
  const source = directUrl('SOURCE_DATABASE_URL');
  const platform = requiredOption(options, 'platform');
  const main = requiredOption(options, 'main');
  const mainTarget = requiredOption(options, 'main-target');
  const tenantPrefix = option(options, 'tenant-prefix');
  const out = requiredOption(options, 'out');

  const existing = await listDatabases(urlFor(source, main));
  if (!existing.has(main))
    throw new Error(`No existe la base ${main} en el origen`);

  const databases: PlannedDatabase[] = [
    {
      source: main,
      target: mainTarget,
      role: tenantPrefix ? 'control' : 'single',
    },
  ];

  if (tenantPrefix) {
    if (!/^[a-z][a-z0-9_]*_$/.test(tenantPrefix)) {
      throw new Error(
        '--tenant-prefix va en minúsculas y termina en "_" (ej. zn_)',
      );
    }
    const tenants = await withClient(urlFor(source, main), async (client) => {
      const { rows } = await client.query<{
        slug: string;
        status: string;
        database_name: string;
      }>(
        `select slug, status, database_name from tenants
         where database_name is not null order by id`,
      );
      return rows;
    });

    for (const tenant of tenants) {
      if (!existing.has(tenant.database_name)) {
        console.warn(
          `! ${tenant.slug} (${tenant.status}) apunta a ${tenant.database_name}, que no existe en el origen: no se muda`,
        );
        continue;
      }
      const target = tenant.database_name.startsWith(tenantPrefix)
        ? tenant.database_name
        : `${tenantPrefix}${tenant.database_name}`;
      if (target.length > MAX_DATABASE_NAME) {
        throw new Error(
          `${target} pasa los ${MAX_DATABASE_NAME} caracteres: elegí su nombre a mano en el plan`,
        );
      }
      databases.push({ source: tenant.database_name, target, role: 'tenant' });
    }

    const planned = new Set(databases.map((d) => d.source));
    for (const name of existing) {
      if (!planned.has(name) && name !== 'postgres') {
        console.warn(
          `! ${name} existe en el origen pero ninguna productora la usa: no se muda`,
        );
      }
    }
  }

  const plan: Plan = { platform, databases };
  validatePlan(plan);
  await writeFile(out, `${JSON.stringify(plan, null, 2)}\n`);
  console.log(`Plan de ${platform} en ${out}:`);
  for (const database of databases) {
    console.log(`  ${database.source} → ${database.target} (${database.role})`);
  }
}

// ── Consultas de apoyo ───────────────────────────────────────────────────────

async function listDatabases(connectionString: string) {
  return withClient(connectionString, async (client) => {
    const { rows } = await client.query<{ datname: string }>(
      `select datname from pg_database where not datistemplate`,
    );
    return new Set(rows.map((row) => row.datname));
  });
}

async function serverMajor(connectionString: string) {
  return withClient(connectionString, async (client) => {
    const { rows } = await client.query<{ server_version_num: string }>(
      'show server_version_num',
    );
    return Math.floor(Number(rows[0].server_version_num) / 10000);
  });
}

async function isFrozen(client: Client, database: string) {
  const { rows } = await client.query<{ setconfig: string[] | null }>(
    `select s.setconfig from pg_db_role_setting s
     join pg_database d on d.oid = s.setdatabase
     where d.datname = $1 and s.setrole = 0`,
    [database],
  );
  return (rows[0]?.setconfig ?? []).includes(
    'default_transaction_read_only=on',
  );
}

function binary(name: 'pg_dump' | 'pg_restore') {
  const folder = process.env.PG_BIN;
  return folder ? path.join(folder, name) : name;
}

async function toolMajor(name: 'pg_dump' | 'pg_restore') {
  const output = await run(binary(name), ['--version']);
  const match = /(\d+)\.\d+/.exec(output);
  if (!match) throw new Error(`No pude leer la versión de ${name}: ${output}`);
  return Number(match[1]);
}

function run(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(output) : reject(new Error(`${command}: ${output}`)),
    );
  });
}

// ── check ────────────────────────────────────────────────────────────────────

async function commandCheck(plan: Plan) {
  const source = directUrl('SOURCE_DATABASE_URL');
  const target = directUrl('TARGET_DATABASE_URL');
  const problems: string[] = [];
  const first = plan.databases[0].source;

  const [sourceMajor, targetMajor, dumpMajor, restoreMajor] = await Promise.all(
    [
      serverMajor(urlFor(source, first)),
      serverMajor(target.toString()),
      toolMajor('pg_dump'),
      toolMajor('pg_restore'),
    ],
  );
  console.log(
    `Postgres: origen ${sourceMajor}, destino ${targetMajor}, pg_dump ${dumpMajor}, pg_restore ${restoreMajor}`,
  );
  if (dumpMajor < sourceMajor)
    problems.push('pg_dump es más viejo que el origen');
  if (restoreMajor < dumpMajor)
    problems.push('pg_restore es más viejo que pg_dump');
  if (targetMajor < sourceMajor)
    problems.push('el destino es más viejo que el origen');

  const sourceDatabases = await listDatabases(urlFor(source, first));
  const targetDatabases = await listDatabases(target.toString());

  await withClient(urlFor(source, first), async (client) => {
    for (const database of plan.databases) {
      if (!sourceDatabases.has(database.source)) {
        problems.push(`no existe ${database.source} en el origen`);
        continue;
      }
      const { rows } = await client.query<{ size: string; sessions: string }>(
        `select pg_size_pretty(pg_database_size($1)) as size,
                (select count(*) from pg_stat_activity
                 where datname = $1 and pid <> pg_backend_pid())::text as sessions`,
        [database.source],
      );
      const frozen = (await isFrozen(client, database.source))
        ? ', en sólo lectura'
        : '';
      console.log(
        `  ${database.source} → ${database.target}: ${rows[0].size}, ${rows[0].sessions} conexiones${frozen}`,
      );
      if (targetDatabases.has(database.target)) {
        problems.push(`${database.target} ya existe en el destino`);
      }
    }
  });

  const control = plan.databases.find((d) => d.role === 'control');
  if (control && sourceDatabases.has(control.source)) {
    await withClient(urlFor(source, control.source), async (client) => {
      for (const tenant of plan.databases.filter((d) => d.role === 'tenant')) {
        const { rowCount } = await client.query(
          'select 1 from tenants where database_name = $1',
          [tenant.source],
        );
        if (rowCount !== 1) {
          problems.push(
            `${tenant.source} no figura en la tabla tenants del control`,
          );
        }
      }
    });
  }

  if (problems.length > 0) {
    console.error('\nProblemas:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return false;
  }
  console.log('\nTodo listo para mudar.');
  return true;
}

// ── freeze / unfreeze ────────────────────────────────────────────────────────

async function commandFreeze(plan: Plan, freeze: boolean) {
  const source = directUrl('SOURCE_DATABASE_URL');
  await withClient(urlFor(source, plan.databases[0].source), async (client) => {
    // Esta conexión entra a una base que puede estar ya en sólo lectura.
    await client.query('set default_transaction_read_only = off');
    for (const { source: database } of plan.databases) {
      await client.query(
        freeze
          ? `alter database ${quoteIdent(database)} set default_transaction_read_only = on`
          : `alter database ${quoteIdent(database)} reset default_transaction_read_only`,
      );
      if (!freeze) {
        console.log(`  ${database}: vuelve a aceptar escrituras`);
        continue;
      }
      // Las conexiones abiertas no toman el cambio: se cortan para que la app
      // se reconecte ya en sólo lectura.
      const { rows } = await client.query<{ ok: boolean | null }>(
        `select pg_terminate_backend(pid) as ok from pg_stat_activity
         where datname = $1 and pid <> pg_backend_pid()`,
        [database],
      );
      const failed = rows.filter((row) => !row.ok).length;
      console.log(
        `  ${database}: sólo lectura, ${rows.length - failed} conexiones cortadas` +
          (failed ? `, ${failed} sin cortar` : ''),
      );
      if (failed) {
        console.warn(
          '    ! Quedaron conexiones abiertas que todavía pueden escribir: reiniciá el cómputo del origen en Neon antes de copiar.',
        );
      }
    }
  });
}

// ── copy ─────────────────────────────────────────────────────────────────────

async function createTargetDatabase(target: URL, name: string) {
  const apiKey = process.env.TARGET_NEON_API_KEY;
  const projectName = process.env.TARGET_NEON_PROJECT_NAME;
  if (!apiKey || !projectName) {
    await withClient(target.toString(), (client) =>
      client.query(`create database ${quoteIdent(name)}`),
    );
    return;
  }

  const neon = async <T>(apiPath: string, init?: RequestInit) => {
    const response = await fetch(`${NEON_API_URL}${apiPath}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(
        `API de Neon (${response.status}) en ${apiPath}: ${await response.text()}`,
      );
    }
    return response.json() as Promise<T>;
  };

  const { projects } = await neon<{ projects: { id: string; name: string }[] }>(
    '/projects?limit=100',
  );
  const project = projects.find((candidate) => candidate.name === projectName);
  if (!project)
    throw new Error(`No encuentro el proyecto ${projectName} en Neon`);

  let branchId = process.env.TARGET_NEON_BRANCH_ID;
  if (!branchId) {
    const { branches } = await neon<{
      branches: { id: string; parent_id?: string | null }[];
    }>(`/projects/${project.id}/branches?limit=100`);
    branchId = branches.find((branch) => !branch.parent_id)?.id;
    if (!branchId)
      throw new Error('No encuentro la rama principal del destino');
  }

  const result = await neon<{ operations?: { id: string }[] }>(
    `/projects/${project.id}/branches/${branchId}/databases`,
    {
      method: 'POST',
      body: JSON.stringify({
        database: { name, owner_name: NEON_DATABASE_OWNER },
      }),
    },
  );

  for (const operation of result.operations ?? []) {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const { operation: current } = await neon<{
        operation: { status: string; error?: string };
      }>(`/projects/${project.id}/operations/${operation.id}`);
      if (current.status === 'finished') break;
      if (['failed', 'cancelled', 'skipped'].includes(current.status)) {
        throw new Error(
          `Neon no pudo crear ${name}: ${current.status} ${current.error ?? ''}`,
        );
      }
      if (Date.now() > deadline)
        throw new Error(`Neon tarda demasiado en crear ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/** pg_dump del origen directo a pg_restore en el destino, en una transacción. */
function dumpAndRestore(sourceUrl: string, targetUrl: string) {
  return new Promise<void>((resolve, reject) => {
    const dump = spawn(
      binary('pg_dump'),
      ['--format=custom', '--no-owner', '--no-acl', '--dbname', sourceUrl],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const restore = spawn(
      binary('pg_restore'),
      [
        '--no-owner',
        '--no-acl',
        '--exit-on-error',
        '--single-transaction',
        '--dbname',
        targetUrl,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );

    let dumpError = '';
    let restoreError = '';
    dump.stderr.on('data', (chunk) => (dumpError += chunk));
    restore.stderr.on('data', (chunk) => (restoreError += chunk));
    dump.stdout.pipe(restore.stdin);

    const codes: { dump?: number | null; restore?: number | null } = {};
    const settle = () => {
      if (!('dump' in codes) || !('restore' in codes)) return;
      if (codes.dump !== 0)
        reject(new Error(`pg_dump falló: ${dumpError.trim()}`));
      else if (codes.restore !== 0) {
        reject(new Error(`pg_restore falló: ${restoreError.trim()}`));
      } else resolve();
    };
    dump.on('error', reject);
    restore.on('error', reject);
    dump.on('close', (code) => {
      codes.dump = code;
      settle();
    });
    restore.on('close', (code) => {
      codes.restore = code;
      settle();
    });
  });
}

async function renameTenantDatabases(target: URL, plan: Plan) {
  const control = plan.databases.find((d) => d.role === 'control');
  if (!control) return;
  const tenants = plan.databases.filter((d) => d.role === 'tenant');

  await withClient(urlFor(target, control.target), async (client) => {
    await client.query('begin');
    try {
      for (const tenant of tenants) {
        if (tenant.source === tenant.target) continue;
        const { rowCount } = await client.query(
          'update tenants set database_name = $2, updated_at = now() where database_name = $1',
          [tenant.source, tenant.target],
        );
        if (rowCount !== 1) {
          throw new Error(
            `Esperaba una productora con base ${tenant.source} y hubo ${rowCount}`,
          );
        }
      }
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  });
  console.log(
    `  ${control.target}: ${tenants.length} productoras apuntan a sus bases nuevas`,
  );
}

async function commandCopy(plan: Plan, options: Map<string, string | true>) {
  const source = directUrl('SOURCE_DATABASE_URL');
  const target = directUrl('TARGET_DATABASE_URL');

  if (!(await commandCheck(plan))) return;

  if (!options.has('allow-writes')) {
    const unfrozen = await withClient(
      urlFor(source, plan.databases[0].source),
      async (client) => {
        const pending: string[] = [];
        for (const { source: database } of plan.databases) {
          if (!(await isFrozen(client, database))) pending.push(database);
        }
        return pending;
      },
    );
    if (unfrozen.length > 0) {
      throw new Error(
        `Estas bases todavía aceptan escrituras: ${unfrozen.join(', ')}. Corré freeze primero (o --allow-writes en un ensayo).`,
      );
    }
  }

  console.log(`\nCopiando ${plan.platform}:`);
  for (const database of plan.databases) {
    const started = Date.now();
    await createTargetDatabase(target, database.target);
    await dumpAndRestore(
      urlFor(source, database.source),
      urlFor(target, database.target),
    );
    console.log(
      `  ${database.source} → ${database.target} (${((Date.now() - started) / 1000).toFixed(1)} s)`,
    );
  }

  await renameTenantDatabases(target, plan);
  const ok = await commandVerify(plan);
  if (!ok) return;

  const main = plan.databases.find((d) => d.role !== 'tenant')!;
  const newUrl = maskedUrl(pooledUrl(urlFor(target, main.target)));
  console.log('\nCambiar en Vercel y en los secretos de GitHub:');
  if (main.role === 'control') {
    console.log(`  CONTROL_DATABASE_URL = ${newUrl}`);
    console.log(
      '  NEON_PROJECT_NAME y NEON_API_KEY = los del proyecto de destino',
    );
    console.log('  TENANT_DATABASE_PREFIX = el prefijo de esta plataforma');
  } else {
    console.log(`  DATABASE_URL (o PLUTO_DATABASE_URL) = ${newUrl}`);
  }
}

// ── verify ───────────────────────────────────────────────────────────────────

type Snapshot = Map<string, string>;

async function snapshot(connectionString: string): Promise<Snapshot> {
  return withClient(connectionString, async (client) => {
    const result: Snapshot = new Map();
    const { rows: tables } = await client.query<{
      schema: string;
      name: string;
    }>(
      `select table_schema as schema, table_name as name
       from information_schema.tables
       where table_type = 'BASE TABLE'
         and table_schema not in ('pg_catalog', 'information_schema')
         and table_schema not like 'pg_%'
       order by 1, 2`,
    );
    for (const table of tables) {
      const { rows } = await client.query<{ count: string }>(
        `select count(*)::text as count from ${quoteIdent(table.schema)}.${quoteIdent(table.name)}`,
      );
      result.set(`tabla ${table.schema}.${table.name}`, rows[0].count);
    }
    const { rows: sequences } = await client.query<{
      schema: string;
      name: string;
      value: string | null;
    }>(
      `select schemaname as schema, sequencename as name, last_value::text as value
       from pg_sequences
       where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    for (const sequence of sequences) {
      result.set(
        `secuencia ${sequence.schema}.${sequence.name}`,
        sequence.value ?? 'sin usar',
      );
    }
    return result;
  });
}

async function commandVerify(plan: Plan) {
  const source = directUrl('SOURCE_DATABASE_URL');
  const target = directUrl('TARGET_DATABASE_URL');
  let ok = true;

  console.log('\nVerificando:');
  for (const database of plan.databases) {
    const [before, after] = await Promise.all([
      snapshot(urlFor(source, database.source)),
      snapshot(urlFor(target, database.target)),
    ]);
    const differences: string[] = [];
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(key) !== after.get(key)) {
        differences.push(
          `${key}: ${before.get(key) ?? 'falta'} → ${after.get(key) ?? 'falta'}`,
        );
      }
    }
    const tables = [...before.keys()].filter((key) =>
      key.startsWith('tabla'),
    ).length;
    if (differences.length === 0) {
      console.log(`  ${database.target}: igual al origen (${tables} tablas)`);
    } else {
      ok = false;
      console.error(`  ${database.target}: ${differences.length} diferencias`);
      for (const difference of differences.slice(0, 20))
        console.error(`    - ${difference}`);
    }
  }

  if (!ok) {
    console.error(
      '\nHay diferencias: no cambies las variables. Si el origen no estaba en sólo lectura, puede haber escrituras nuevas; si no, revisá el error.',
    );
    process.exitCode = 1;
  }
  return ok;
}

// ── drop-target ──────────────────────────────────────────────────────────────

async function commandDropTarget(
  plan: Plan,
  options: Map<string, string | true>,
) {
  if (option(options, 'confirm') !== plan.platform) {
    throw new Error(
      `Borra bases del destino: confirmalo con --confirm ${plan.platform}`,
    );
  }
  const target = directUrl('TARGET_DATABASE_URL');
  const existing = await listDatabases(target.toString());
  await withClient(target.toString(), async (client) => {
    for (const { target: database } of plan.databases) {
      if (!existing.has(database)) continue;
      await client.query(`drop database ${quoteIdent(database)} with (force)`);
      console.log(`  ${database}: borrada del destino`);
    }
  });
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'plan') return commandPlan(options);

  const commands: Record<string, (plan: Plan) => Promise<unknown>> = {
    check: commandCheck,
    freeze: (plan) => commandFreeze(plan, true),
    unfreeze: (plan) => commandFreeze(plan, false),
    copy: (plan) => commandCopy(plan, options),
    verify: commandVerify,
    'drop-target': (plan) => commandDropTarget(plan, options),
  };
  const handler = command ? commands[command] : undefined;
  if (!handler) {
    throw new Error(
      'Uso: npm run neon:consolidate -- <plan|check|freeze|copy|verify|unfreeze|drop-target> --plan <archivo.json>',
    );
  }
  await handler(await readPlan(requiredOption(options, 'plan')));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
