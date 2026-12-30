'use client';

import { useSession } from 'next-auth/react';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  cameraFeedback,
  type ContactCard,
  errorCard,
  queuedCard,
  serverCard,
} from '@/components/contacts/contact-card';
import {
  type ContactSyncResult,
  isBrowserOnline,
  isNetworkError,
  useContactOutbox,
  withTimeout,
} from '@/components/contacts/useContactOutbox';
import {
  CONFLICT_NOTICE_MS,
  INFO_NOTICE_MS,
  MAX_NOTICES,
  type ScanNotice,
} from '@/components/event/individual/scan/ScanNotices';
import { type ScanDisplayResult } from '@/components/event/individual/scan/scan-result';
import { useNetwork } from '@/components/event/individual/scan/useNetwork';
import { parseContactCard } from '@/lib/contacts/contact-card-qr';
import { trpc } from '@/server/trpc/client';

/** Escaneos de esta sesión que guarda el historial. */
const MAX_HISTORY = 100;

/**
 * Lo que hace el escáner de "agendar contactos", sin su diseño: agenda cada QR
 * (o lo guarda en el celular sin señal), junta el historial y guarda las notas.
 */
export function useContactScanner() {
  const { data: session } = useSession();
  const userId = session?.user?.id ?? null;
  const utils = trpc.useUtils();
  const { online } = useNetwork();

  const eventsQuery = trpc.contacts.scannerEvents.useQuery(undefined, {
    retry: 1,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
    // Un evento que empieza mientras la pantalla está abierta.
    refetchInterval: 5 * 60_000,
  });
  const events = eventsQuery.data ?? [];
  // Sin señal la consulta queda en pausa: no es "sin eventos".
  const eventsError =
    (eventsQuery.isError && isNetworkError(eventsQuery.error)) ||
    (!online && !eventsQuery.data)
      ? 'Sin señal: no sabemos qué eventos están activos. Lo que escanees se guarda en el celular.'
      : eventsQuery.isError
        ? eventsQuery.error.message
        : null;

  const [cards, setCards] = useState<ContactCard[]>([]);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  /** Nota escrita y no guardada, por tarjeta. */
  const draftsRef = useRef(new Map<string, string>());
  const [scanInFlight, setScanInFlight] = useState(false);

  const [notices, setNotices] = useState<ScanNotice[]>([]);
  const showNotice = useCallback((notice: ScanNotice) => {
    setNotices((prev) =>
      [notice, ...prev.filter((n) => n.id !== notice.id)].slice(0, MAX_NOTICES),
    );
  }, []);
  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const onSynced = useCallback(
    (results: ContactSyncResult[]) => {
      const byId = new Map(results.map((r) => [r.clientScanId, r]));
      setCards((prev) =>
        prev.map((card) => {
          const result = card.queuedId ? byId.get(card.queuedId) : undefined;
          if (!result) return card;
          const synced = serverCard(card.key, result.outcome, result.contact);
          return { ...synced, at: card.at };
        }),
      );
      const stored = results.filter(
        (r) => r.outcome === 'created' || r.outcome === 'existing',
      ).length;
      const rejected = results.length - stored;
      if (stored > 0) {
        showNotice({
          id: `synced-${results[0]!.clientScanId}`,
          tone: 'info',
          title: `Se ${stored === 1 ? 'subió 1 contacto guardado' : `subieron ${stored} contactos guardados`} sin señal`,
          body: 'Ya están en Mis contactos.',
          autoHideMs: INFO_NOTICE_MS,
        });
      }
      if (rejected > 0) {
        showNotice({
          id: `rejected-${results[0]!.clientScanId}`,
          tone: 'warn',
          title: `${rejected === 1 ? '1 escaneo hecho sin señal no se agendó' : `${rejected} escaneos hechos sin señal no se agendaron`}`,
          body: 'El ticket no era de un evento con agendar contactos o el QR no era válido. Están en el historial.',
          autoHideMs: CONFLICT_NOTICE_MS,
        });
      }
      void utils.contacts.list.invalidate();
    },
    [showNotice, utils],
  );
  const outbox = useContactOutbox(userId, { onSynced });

  const saveNote = useCallback(
    async (card: ContactCard, note: string) => {
      const normalized = note.trim() === '' ? null : note.trim();
      // La tarjeta pudo cambiar (se subió el escaneo mientras se escribía).
      const latest =
        cardsRef.current.find((item) => item.key === card.key) ?? card;
      let notePending = false;

      if (
        latest.queuedId &&
        (await outbox.setQueuedScanNote(latest.queuedId, normalized))
      ) {
        notePending = true;
      } else {
        const contactId = latest.contactId;
        if (!contactId) return;
        try {
          await withTimeout((signal) =>
            utils.client.contacts.updateNote.mutate(
              { id: contactId, note: normalized },
              { signal },
            ),
          );
        } catch (error) {
          if (!isNetworkError(error)) {
            toast.error(
              error instanceof Error
                ? error.message
                : 'No se pudo guardar la nota',
            );
            throw error;
          }
          await outbox.enqueueNote(contactId, normalized);
          notePending = true;
        }
      }

      draftsRef.current.delete(card.key);
      setCards((prev) =>
        prev.map((item) =>
          item.key === latest.key ||
          (latest.queuedId && item.queuedId === latest.queuedId) ||
          (latest.contactId && item.contactId === latest.contactId)
            ? { ...item, note: normalized, notePending }
            : item,
        ),
      );
      void utils.contacts.list.invalidate();
    },
    [outbox, utils],
  );

  /** Nota escrita en la tarjeta anterior y sin guardar: se guarda sola. */
  const saveCurrentDraft = useCallback(() => {
    const current = cardsRef.current[0];
    if (!current) return;
    const draft = draftsRef.current.get(current.key);
    if (draft !== undefined && draft.trim() !== (current.note ?? '')) {
      void saveNote(current, draft).catch(() => {});
    }
  }, [saveNote]);

  const onScan = useCallback(
    async (code: string): Promise<ScanDisplayResult> => {
      saveCurrentDraft();
      const key = crypto.randomUUID();
      const at = Date.now();
      // QR de contacto: el nombre se ve aunque no haya señal.
      const previewName = parseContactCard(code)?.fullName ?? null;

      const queue = async () => {
        try {
          await outbox.enqueueScan({ id: key, code, at });
          return queuedCard(key, key, null, false, previewName);
        } catch {
          return errorCard(
            key,
            'No hay señal y este celular no pudo guardar el escaneo. Probá de nuevo.',
          );
        }
      };

      let card: ContactCard;
      setScanInFlight(true);
      try {
        const queued = await outbox.findQueuedScan(code);
        if (queued) {
          card = queuedCard(key, queued.id, queued.note, true, previewName);
        } else if (!isBrowserOnline()) {
          card = await queue();
        } else {
          try {
            const result = await withTimeout((signal) =>
              utils.client.contacts.scan.mutate(
                { clientScanId: key, code, at },
                { signal },
              ),
            );
            card = serverCard(key, result.outcome, result.contact);
            if (result.outcome === 'created') {
              void utils.contacts.list.invalidate();
            }
          } catch (error) {
            // Si el pedido llegó y se perdió la respuesta, al subirlo con el
            // mismo id el servidor devuelve el mismo contacto.
            card = isNetworkError(error)
              ? await queue()
              : errorCard(
                  key,
                  error instanceof Error ? error.message : 'Error inesperado',
                );
          }
        }
      } finally {
        setScanInFlight(false);
      }

      setCards((prev) => [card, ...prev].slice(0, MAX_HISTORY));
      return {
        status: cameraFeedback(card.status),
        text: card.text,
        ticket: null,
        decidedBy: 'server',
        mode: 'off',
        ...(card.status === 'queued' && { errorCode: 'OFFLINE' as const }),
      };
    },
    [outbox, saveCurrentDraft, utils],
  );

  const getHealthExtra = useCallback(
    () => ({ purpose: 'contacts', pending: outbox.pending }),
    [outbox.pending],
  );

  const setDraft = useCallback((key: string, draft: string) => {
    draftsRef.current.set(key, draft);
  }, []);

  return {
    online,
    events,
    eventsLoading: eventsQuery.isLoading,
    eventsError,
    refetchEvents: eventsQuery.refetch,
    cards,
    scanInFlight,
    notices,
    dismissNotice,
    outbox,
    saveNote,
    saveCurrentDraft,
    setDraft,
    onScan,
    getHealthExtra,
  };
}
