// Antes que cualquier módulo de la app: el panel central de una instancia
// multi-tenant. La base de control no se usa (las productoras se pasan a mano).
import { SINGLE_TENANT_ENV_KEYS } from '@/lib/config/single-tenant-config';
import { databaseUrl } from '@tests/night-metrics/pluto-helpers';

for (const key of SINGLE_TENANT_ENV_KEYS) delete process.env[key];
process.env.ROOT_DOMAIN = 'pn.test';
process.env.CONTROL_DATABASE_URL = databaseUrl('pn_control_kpis_sin_usar');
process.env.NEON_API_KEY = 'neon-test-fake';
process.env.NEON_PROJECT_NAME = 'pn-control-kpis';
