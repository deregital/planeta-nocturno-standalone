/**
 * Plazos de los pedidos de Pluto que leen muchas productoras. Pluto corta a
 * los 20 segundos y, si corta, pierde la respuesta entera: una productora
 * lenta (la URL de su base se busca en la API de Neon, conectar puede tardar,
 * una consulta puede trabarse) no puede arrastrar a las demás.
 *
 * - `tenantMs`: lo que puede tardar cada productora (buscar la base, conectar
 *   y consultar). Pasado ese tiempo va como caída y se sigue con la próxima.
 * - `responseMs`: lo que puede tardar el pedido entero, contado desde que se
 *   arma el plazo. Las productoras que no llegaron a empezar a tiempo van como
 *   caídas sin consultarse.
 * - `statementMs`: el tope de cada consulta de métricas en la base, por debajo
 *   de `tenantMs` para que la base no siga trabajando para nadie.
 *
 * Es un objeto y no constantes para que las pruebas lo achiquen.
 */
export const plutoTimeouts = {
  tenantMs: 5_000,
  responseMs: 14_000,
  statementMs: 4_000,
};

/** Con menos tiempo que esto no vale la pena empezar con otra productora. */
const MIN_USEFUL_MS = 50;

export class TenantDeadlineError extends Error {
  constructor(readonly afterMs: number) {
    super(`La productora no respondió en ${afterMs} ms`);
    this.name = 'TenantDeadlineError';
  }
}

/**
 * Devuelve `run(work)`: corre `work` con el plazo de una productora, recortado
 * a lo que queda del pedido. Si se vence, rechaza con TenantDeadlineError y
 * `work` sigue sola (su resultado se descarta; la conexión queda en caché para
 * la vuelta siguiente).
 */
export function createTenantDeadline({
  tenantMs = plutoTimeouts.tenantMs,
  responseMs = plutoTimeouts.responseMs,
}: { tenantMs?: number; responseMs?: number } = {}) {
  const responseEndsAt = Date.now() + responseMs;

  return function run<T>(work: () => Promise<T>): Promise<T> {
    const ms = Math.min(tenantMs, responseEndsAt - Date.now());
    if (ms < MIN_USEFUL_MS) return Promise.reject(new TenantDeadlineError(0));

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new TenantDeadlineError(ms)), ms);
      Promise.resolve()
        .then(work)
        .then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error: unknown) => {
            clearTimeout(timer);
            reject(error);
          },
        );
    });
  };
}
