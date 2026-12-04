import type { QueueItem } from "./queue.ts";

export interface OfflineQueueStorage {
  list(): Promise<QueueItem[]>;
  put(item: QueueItem): Promise<void>;
  remove(id: string): Promise<void>;
}

/** In-memory adapter for tests and environments without IndexedDB. */
export class MemoryQueueStorage implements OfflineQueueStorage {
  private readonly values = new Map<string, QueueItem>();

  constructor(initial: QueueItem[] = []) {
    for (const item of initial) this.values.set(item.id, item);
  }

  async list(): Promise<QueueItem[]> {
    return [...this.values.values()];
  }

  async put(item: QueueItem): Promise<void> {
    this.values.set(item.id, item);
  }

  async remove(id: string): Promise<void> {
    this.values.delete(id);
  }
}

const DB_NAME = "logistics-driver-offline";
const DB_VERSION = 1;
const STORE_NAME = "queue";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb open failed"));
  });
}

/** Browser IndexedDB adapter holding pending driver actions across reloads. */
export class IndexedDbQueueStorage implements OfflineQueueStorage {
  async list(): Promise<QueueItem[]> {
    const database = await openDatabase();
    try {
      return await new Promise<QueueItem[]>((resolve, reject) => {
        const request = database
          .transaction(STORE_NAME, "readonly")
          .objectStore(STORE_NAME)
          .getAll();
        request.onsuccess = () => resolve(request.result as QueueItem[]);
        request.onerror = () => reject(request.error ?? new Error("indexeddb list failed"));
      });
    } finally {
      database.close();
    }
  }

  async put(item: QueueItem): Promise<void> {
    const database = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(item);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("indexeddb put failed"));
      });
    } finally {
      database.close();
    }
  }

  async remove(id: string): Promise<void> {
    const database = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).delete(id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("indexeddb remove failed"));
      });
    } finally {
      database.close();
    }
  }
}

export function createDefaultQueueStorage(): OfflineQueueStorage {
  return typeof indexedDB === "undefined"
    ? new MemoryQueueStorage()
    : new IndexedDbQueueStorage();
}
