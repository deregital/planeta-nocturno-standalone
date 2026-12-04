/**
 * Códigos de Postgres que se resuelven repitiendo la transacción: Postgres ya
 * la deshizo entera, así que volver a correrla no duplica nada.
 *   40P01 deadlock_detected · 40001 serialization_failure
 */
const RETRYABLE_PG_CODES = new Set(['40P01', '40001']);

/** Busca el código de Postgres en el error o en sus `cause` (Drizzle envuelve el de pg). */
export function isRetryableTransactionError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && RETRYABLE_PG_CODES.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Corre la transacción y, si Postgres la corta por un deadlock o un conflicto
 * de serialización, la repite una vez antes de mostrarle el error a la persona.
 * `fn` tiene que abrir su propia transacción: cada intento empieza de cero.
 */
export async function retryTransactionOnce<T>(
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isRetryableTransactionError(error)) throw error;
    // Un poco de espera al azar para que las dos no vuelvan a chocar igual.
    await new Promise((resolve) =>
      setTimeout(resolve, 20 + Math.random() * 80),
    );
    return fn();
  }
}
