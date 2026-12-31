import { Client } from 'pg';

/** Cambia la edition de la plataforma sembrada que usan los recorridos. */
export async function setEdition(edition: string) {
  const control = new Client({
    connectionString: process.env.CONTROL_DATABASE_URL,
  });
  await control.connect();
  await control.query(`UPDATE tenants SET edition = $1 WHERE slug = 'prueba'`, [
    edition,
  ]);
  await control.end();
}
