/**
 * Cola del celular para agendar contactos sin señal. Se guarda en IndexedDB
 * ANTES de mostrar el verde: si la pestaña se cierra, se sube al volver a
 * abrir "Contactos" con red. Cada escaneo lleva el `clientScanId` que generó
 * el celular, así una subida repetida no duplica el contacto.
 *
 * Base aparte de la de la puerta (`pn-scanner`): son colas distintas, con
 * dueños y endpoints distintos.
 */

/** Escaneo hecho sin señal, todavía sin subir. */
export type QueuedContactScan = {
  kind: 'scan';
  /** clientScanId. */
  id: string;
  userId: string;
  /** Lo que leyó la cámara; el servidor lo descifra al subir. */
  code: string;
  /** Hora del escaneo (ms epoch). */
  at: number;
  note: string | null;
  createdAt: number;
};

/** Nota de un contacto ya agendado que no se pudo guardar por falta de señal. */
export type QueuedContactNote = {
  kind: 'note';
  /** `note:<contactId>`: una sola nota pendiente por contacto, la última. */
  id: string;
  userId: string;
  contactId: string;
  note: string | null;
  createdAt: number;
};

export type ContactOutboxEntry = QueuedContactScan | QueuedContactNote;

export const queuedNoteId = (contactId: string) => `note:${contactId}`;

export interface ContactOutboxStore {
  /** false: no persiste (sin IndexedDB); se pierde al cerrar la pestaña. */
  readonly persistent: boolean;
  list(): Promise<ContactOutboxEntry[]>;
  put(entry: ContactOutboxEntry): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

const DB_NAME = 'pn-contacts';
const STORE = 'outbox';

function requestToPromise<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB abort'));
  });
}

export class IndexedDbContactOutbox implements ContactOutboxStore {
  readonly persistent = true;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open() {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB no disponible'));
        return;
      }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB bloqueada'));
    }).catch((error) => {
      this.dbPromise = null;
      throw error;
    });
    return this.dbPromise;
  }

  private async tx(mode: IDBTransactionMode) {
    const db = await this.open();
    // `strict`: queda en disco antes de que se muestre el verde.
    return db.transaction(STORE, mode, { durability: 'strict' });
  }

  async list() {
    const tx = await this.tx('readonly');
    return requestToPromise(tx.objectStore(STORE).getAll()) as Promise<
      ContactOutboxEntry[]
    >;
  }

  async put(entry: ContactOutboxEntry) {
    const tx = await this.tx('readwrite');
    tx.objectStore(STORE).put(entry);
    await transactionDone(tx);
  }

  async remove(ids: string[]) {
    if (ids.length === 0) return;
    const tx = await this.tx('readwrite');
    const store = tx.objectStore(STORE);
    for (const id of ids) store.delete(id);
    await transactionDone(tx);
  }
}

/** Para pruebas y para cuando no hay IndexedDB (no persiste). */
export class MemoryContactOutbox implements ContactOutboxStore {
  readonly persistent = false;
  entries = new Map<string, ContactOutboxEntry>();

  async list() {
    return [...this.entries.values()];
  }

  async put(entry: ContactOutboxEntry) {
    this.entries.set(entry.id, entry);
  }

  async remove(ids: string[]) {
    for (const id of ids) this.entries.delete(id);
  }
}

/** Escaneos a subir, en el orden en que se hicieron (dos notas del mismo ticket se suman en orden). */
export function pendingScans(entries: ContactOutboxEntry[], userId: string) {
  return entries
    .filter(
      (entry): entry is QueuedContactScan =>
        entry.kind === 'scan' && entry.userId === userId,
    )
    .sort((a, b) => a.at - b.at);
}

export function pendingNotes(entries: ContactOutboxEntry[], userId: string) {
  return entries.filter(
    (entry): entry is QueuedContactNote =>
      entry.kind === 'note' && entry.userId === userId,
  );
}
