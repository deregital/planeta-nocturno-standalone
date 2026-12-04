'use client';

import { TRPCClientError } from '@trpc/client';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  type ContactOutboxEntry,
  type ContactOutboxStore,
  IndexedDbContactOutbox,
  MemoryContactOutbox,
  pendingNotes,
  pendingScans,
  type QueuedContactScan,
  queuedNoteId,
} from '@/components/contacts/contact-outbox';
import { MAX_CONTACT_SYNC } from '@/lib/contacts/contact-scan';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

export type ContactSyncResult = RouterOutputs['contacts']['sync'][number];

/** Un pedido colgado (señal que va y viene) se corta y se reintenta después. */
export const CONTACT_REQUEST_TIMEOUT_MS = 10_000;
const RETRY_INTERVAL_MS = 15_000;

/** El pedido no llegó al servidor (sin señal, cortado): se guarda para después. */
export function isNetworkError(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (!(error instanceof TRPCClientError)) return true;
  return !error.data?.code;
}

export function isBrowserOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Corre `run` con un AbortSignal que se corta a CONTACT_REQUEST_TIMEOUT_MS. */
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    CONTACT_REQUEST_TIMEOUT_MS,
  );
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function createStore(): ContactOutboxStore {
  return typeof indexedDB === 'undefined'
    ? new MemoryContactOutbox()
    : new IndexedDbContactOutbox();
}

/**
 * Cola offline de "agendar contactos" del usuario: guarda escaneos y notas
 * sin señal y los sube solos cuando vuelve la red (al abrir la pantalla, al
 * volver la conexión o la pestaña, y cada 15 s mientras quede algo).
 */
export function useContactOutbox(
  userId: string | null,
  {
    onSynced,
  }: {
    /** Resultado de cada escaneo subido (para la tarjeta y los avisos). */
    onSynced?: (results: ContactSyncResult[]) => void;
  } = {},
) {
  const utils = trpc.useUtils();
  const storeRef = useRef<ContactOutboxStore | null>(null);
  const [entries, setEntries] = useState<ContactOutboxEntry[]>([]);
  const [persistent, setPersistent] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const flushingRef = useRef(false);
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;

  const getStore = useCallback(async () => {
    if (!storeRef.current) {
      const store = createStore();
      try {
        await store.list();
        storeRef.current = store;
      } catch {
        // Modo privado o almacenamiento bloqueado: sigue, pero sin persistir.
        storeRef.current = new MemoryContactOutbox();
      }
      setPersistent(storeRef.current.persistent);
    }
    return storeRef.current;
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) return [];
    const all = await (await getStore()).list();
    const mine = all.filter((entry) => entry.userId === userId);
    setEntries(mine);
    return mine;
  }, [getStore, userId]);

  const flush = useCallback(async () => {
    if (!userId || flushingRef.current || !isBrowserOnline()) return;
    flushingRef.current = true;
    setSyncing(true);
    try {
      const store = await getStore();
      let current = await refresh();

      for (;;) {
        const batch = pendingScans(current, userId).slice(0, MAX_CONTACT_SYNC);
        if (batch.length === 0) break;
        const results = await withTimeout((signal) =>
          utils.client.contacts.sync.mutate(
            {
              scans: batch.map((scan) => ({
                clientScanId: scan.id,
                code: scan.code,
                at: scan.at,
                note: scan.note,
              })),
            },
            { signal },
          ),
        );
        await store.remove(results.map((result) => result.clientScanId));
        onSyncedRef.current?.(results);
        current = await refresh();
      }

      for (const note of pendingNotes(current, userId)) {
        try {
          await withTimeout((signal) =>
            utils.client.contacts.updateNote.mutate(
              { id: note.contactId, note: note.note },
              { signal },
            ),
          );
        } catch (error) {
          if (isNetworkError(error)) throw error;
          // El contacto ya no existe (ticket en la papelera): no hay dónde guardarla.
        }
        await store.remove([note.id]);
      }
      await refresh();
    } catch {
      // Sin señal o el servidor no respondió: queda en la cola y se reintenta.
    } finally {
      flushingRef.current = false;
      setSyncing(false);
    }
  }, [getStore, refresh, userId, utils]);

  useEffect(() => {
    if (!userId) return;
    void refresh().then(() => flush());
    const onOnline = () => void flush();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void flush();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [flush, refresh, userId]);

  const pending = entries.length;
  useEffect(() => {
    if (pending === 0) return;
    const timer = setInterval(() => void flush(), RETRY_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [flush, pending]);

  /** Guarda un escaneo sin señal. Resuelve cuando ya está en el celular. */
  const enqueueScan = useCallback(
    async (input: { id: string; code: string; at: number }) => {
      if (!userId) throw new Error('Sin sesión');
      const entry: QueuedContactScan = {
        kind: 'scan',
        id: input.id,
        userId,
        code: input.code,
        at: input.at,
        note: null,
        createdAt: Date.now(),
      };
      await (await getStore()).put(entry);
      await refresh();
      return entry;
    },
    [getStore, refresh, userId],
  );

  /** Escaneo del mismo QR que sigue en la cola (escaneado dos veces sin señal). */
  const findQueuedScan = useCallback(
    async (code: string) => {
      if (!userId) return undefined;
      const all = await (await getStore()).list();
      return pendingScans(all, userId).find((entry) => entry.code === code);
    },
    [getStore, userId],
  );

  /** Cambia la nota de un escaneo que sigue en la cola. */
  const setQueuedScanNote = useCallback(
    async (id: string, note: string | null) => {
      const store = await getStore();
      const entry = (await store.list()).find((item) => item.id === id);
      if (!entry || entry.kind !== 'scan') return false;
      await store.put({ ...entry, note });
      await refresh();
      return true;
    },
    [getStore, refresh],
  );

  /** Guarda la nota de un contacto ya agendado para subirla después. */
  const enqueueNote = useCallback(
    async (contactId: string, note: string | null) => {
      if (!userId) throw new Error('Sin sesión');
      await (
        await getStore()
      ).put({
        kind: 'note',
        id: queuedNoteId(contactId),
        userId,
        contactId,
        note,
        createdAt: Date.now(),
      });
      await refresh();
    },
    [getStore, refresh, userId],
  );

  return {
    entries,
    pending,
    persistent,
    syncing,
    flush,
    enqueueScan,
    findQueuedScan,
    setQueuedScanNote,
    enqueueNote,
  };
}

export type ContactOutbox = ReturnType<typeof useContactOutbox>;
