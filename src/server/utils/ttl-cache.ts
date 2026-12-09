/**
 * Un caché en memoria con vencimiento, por instancia del servidor. Dos pedidos
 * a la vez por la misma clave comparten la misma consulta; si falla, no queda
 * guardada. Para datos que pueden llegar con unos minutos de atraso.
 */
export function createTtlCache<T>({
  ttlMs,
  maxEntries = 200,
  now = Date.now,
}: {
  ttlMs: number;
  maxEntries?: number;
  now?: () => number;
}) {
  const entries = new Map<string, { value: Promise<T>; expiresAt: number }>();

  function sweep(at: number) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= at) entries.delete(key);
    }
    // Map recorre en orden de inserción: se van las más viejas.
    while (entries.size >= maxEntries) {
      entries.delete(entries.keys().next().value!);
    }
  }

  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const at = now();
      const cached = entries.get(key);
      if (cached && cached.expiresAt > at) return cached.value;

      sweep(at);
      const value = load();
      const entry = { value, expiresAt: at + ttlMs };
      entries.set(key, entry);
      value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return value;
    },
    /** Lo guardado, si todavía vale (sin consultar). */
    peek(key: string): Promise<T> | undefined {
      const cached = entries.get(key);
      return cached && cached.expiresAt > now() ? cached.value : undefined;
    },
    clear() {
      entries.clear();
    },
  };
}
