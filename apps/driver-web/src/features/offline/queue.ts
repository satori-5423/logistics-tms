import type { CreateTrackingEventInput, PodKind } from "@logistics/contracts";
import type { Principal } from "@logistics/api-client";
import { isPermanentQueueError, queueErrorLabel } from "./queue-errors.ts";
import type { OfflineQueueStorage } from "./storage.ts";

export interface QueuedEventPayload {
  type: "event";
  waybillNo: string;
  input: Omit<CreateTrackingEventInput, "waybillNo">;
}

export interface QueuedPodInput {
  file: Blob;
  filename: string;
  kind: PodKind;
  note?: string;
  receivedBy?: string;
  capturedAt?: string;
}

export interface QueuedPodPayload extends QueuedPodInput {
  type: "pod";
  waybillNo: string;
}

export type QueuePayload = QueuedEventPayload | QueuedPodPayload;

export type QueueStatus = "pending" | "failed";

export interface QueueItem {
  id: string;
  /** Principal scope (`tenantId:userId`) that owns this queued action. */
  owner: string;
  createdAt: number;
  attempts: number;
  status: QueueStatus;
  lastError?: string;
  payload: QueuePayload;
}

export interface SyncResult {
  synced: number;
  stopped: boolean;
}

export interface OfflineQueueOptions {
  execute: (payload: QueuePayload) => Promise<void>;
  now?: () => number;
  makeId?: () => string;
}

export function queueOwner(principal: Pick<Principal, "tenantId" | "userId">): string {
  return `${principal.tenantId}:${principal.userId}`;
}

function sortItems(items: QueueItem[]): QueueItem[] {
  return [...items].sort(
    (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
  );
}

function defaultId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Persistent per-principal FIFO queue for driver actions. Load, sync and
 * mutations only touch items owned by the requested owner, so switching users
 * hides and parks the previous user's pending actions. Sync is single-flight
 * per owner.
 */
export class OfflineQueueService {
  private owner: string | null = null;
  private items: QueueItem[] = [];
  private loaded = false;
  private readonly syncPromises = new Map<string, Promise<SyncResult>>();
  private lastCreatedAt = 0;
  private readonly listeners = new Set<(items: QueueItem[]) => void>();

  constructor(
    private readonly storage: OfflineQueueStorage,
    private readonly options: OfflineQueueOptions,
  ) {}

  get snapshot(): QueueItem[] {
    return this.items;
  }

  get activeOwner(): string | null {
    return this.owner;
  }

  subscribe(listener: (items: QueueItem[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const copy = [...this.items];
    for (const listener of this.listeners) listener(copy);
  }

  private async readOwner(owner: string): Promise<QueueItem[]> {
    const stored = await this.storage.list();
    return sortItems(stored.filter((item) => item.owner === owner));
  }

  private applyOwner(owner: string, items: QueueItem[]): void {
    this.owner = owner;
    this.items = items;
    this.loaded = true;
    this.lastCreatedAt = items.reduce((latest, item) => Math.max(latest, item.createdAt), 0);
    this.emit();
  }

  async load(owner: string): Promise<QueueItem[]> {
    if (this.owner !== owner || !this.loaded) {
      this.applyOwner(owner, await this.readOwner(owner));
    }
    return this.items;
  }

  private async ensureOwner(owner: string): Promise<void> {
    if (this.owner !== owner || !this.loaded) await this.load(owner);
  }

  private nextCreatedAt(): number {
    const now = this.options.now?.() ?? Date.now();
    const next = Math.max(now, this.lastCreatedAt + 1);
    this.lastCreatedAt = next;
    return next;
  }

  private async enqueue(owner: string, payload: QueuePayload): Promise<QueueItem> {
    await this.ensureOwner(owner);
    const item: QueueItem = {
      id: (this.options.makeId ?? defaultId)(),
      owner,
      createdAt: this.nextCreatedAt(),
      attempts: 0,
      status: "pending",
      payload,
    };
    await this.storage.put(item);
    if (this.owner === owner) {
      this.items = sortItems([...this.items, item]);
      this.emit();
    }
    return item;
  }

  enqueueEvent(
    owner: string,
    waybillNo: string,
    input: Omit<CreateTrackingEventInput, "waybillNo">,
  ): Promise<QueueItem> {
    return this.enqueue(owner, { type: "event", waybillNo, input });
  }

  enqueuePod(owner: string, waybillNo: string, input: QueuedPodInput): Promise<QueueItem> {
    return this.enqueue(owner, { type: "pod", waybillNo, ...input });
  }

  async retry(owner: string, id: string): Promise<void> {
    await this.ensureOwner(owner);
    const item = this.items.find((entry) => entry.id === id && entry.owner === owner);
    if (!item) return;
    const next: QueueItem = { ...item, status: "pending", lastError: undefined };
    await this.storage.put(next);
    if (this.owner === owner) {
      this.items = sortItems(this.items.map((entry) => (entry.id === id ? next : entry)));
      this.emit();
    }
  }

  async remove(owner: string, id: string): Promise<void> {
    await this.ensureOwner(owner);
    const item = this.items.find((entry) => entry.id === id && entry.owner === owner);
    if (!item) return;
    await this.storage.remove(id);
    if (this.owner === owner) {
      this.items = this.items.filter((entry) => entry.id !== id);
      this.emit();
    }
  }

  sync(owner: string): Promise<SyncResult> {
    const running = this.syncPromises.get(owner);
    if (running) return running;
    const promise = this.runSync(owner).finally(() => {
      this.syncPromises.delete(owner);
    });
    this.syncPromises.set(owner, promise);
    return promise;
  }

  private async runSync(owner: string): Promise<SyncResult> {
    let synced = 0;
    let stopped = false;
    const pending = (await this.readOwner(owner)).filter((item) => item.status === "pending");
    for (const item of pending) {
      try {
        await this.options.execute(item.payload);
        await this.storage.remove(item.id);
        synced += 1;
      } catch (error) {
        const permanent = isPermanentQueueError(error);
        const next: QueueItem = {
          ...item,
          attempts: item.attempts + 1,
          lastError: queueErrorLabel(error),
          status: permanent ? "failed" : "pending",
        };
        await this.storage.put(next);
        if (!permanent) {
          stopped = true;
          break;
        }
      }
    }
    if (this.owner === owner || !this.loaded) {
      const latest = await this.readOwner(owner);
      if (this.owner === owner || !this.loaded) this.applyOwner(owner, latest);
    }
    return { synced, stopped };
  }
}
