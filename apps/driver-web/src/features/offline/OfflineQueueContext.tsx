import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CreateTrackingEventInput } from "@logistics/contracts";
import { useAuth } from "../../auth.tsx";
import { shouldEnqueueError } from "./queue-errors.ts";
import {
  OfflineQueueService,
  queueOwner,
  type QueueItem,
  type QueuePayload,
  type QueuedPodInput,
} from "./queue.ts";
import { createDefaultQueueStorage } from "./storage.ts";

export type DeliveryResult = "sent" | "queued";

export interface OfflineQueueContextValue {
  items: QueueItem[];
  pendingCount: number;
  failedItems: QueueItem[];
  offline: boolean;
  syncing: boolean;
  lastSynced: number;
  submitEvent: (
    waybillNo: string,
    input: Omit<CreateTrackingEventInput, "waybillNo">,
  ) => Promise<DeliveryResult>;
  submitPod: (waybillNo: string, input: QueuedPodInput) => Promise<DeliveryResult>;
  syncNow: () => Promise<void>;
  retryItem: (id: string) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  dismissLastSynced: () => void;
}

const OfflineQueueContext = createContext<OfflineQueueContextValue | null>(null);

function onlineNow(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

export function OfflineQueueProvider({ children }: { children: ReactNode }) {
  const { api, principal } = useAuth();
  const queryClient = useQueryClient();
  const apiRef = useRef(api);
  apiRef.current = api;
  const owner = principal ? queueOwner(principal) : null;
  const ownerRef = useRef<string | null>(owner);
  ownerRef.current = owner;
  const serviceRef = useRef<OfflineQueueService | null>(null);
  if (!serviceRef.current) {
    serviceRef.current = new OfflineQueueService(createDefaultQueueStorage(), {
      execute: async (payload: QueuePayload) => {
        if (payload.type === "event") {
          await apiRef.current.driver.addEvent(payload.waybillNo, payload.input);
        } else {
          await apiRef.current.driver.uploadPod(payload.waybillNo, {
            file: payload.file,
            filename: payload.filename,
            kind: payload.kind,
            note: payload.note,
            receivedBy: payload.receivedBy,
            capturedAt: payload.capturedAt,
          });
        }
      },
    });
  }

  const [items, setItems] = useState<QueueItem[]>([]);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(() => !onlineNow());
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState(0);

  useEffect(() => {
    const service = serviceRef.current!;
    return service.subscribe((next) => {
      if (service.activeOwner === ownerRef.current) setItems(next);
    });
  }, []);

  useEffect(() => {
    const goOnline = () => setOffline(false);
    const goOffline = () => setOffline(true);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLastSynced(0);
    setItems([]);
    if (!owner) {
      setReady(true);
      return;
    }
    setReady(false);
    serviceRef.current!
      .load(owner)
      .then((next) => {
        if (active) setItems(next);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [owner]);

  const syncNow = useCallback(async () => {
    const currentOwner = ownerRef.current;
    if (!currentOwner) return;
    const service = serviceRef.current!;
    setSyncing(true);
    setLastSynced(0);
    try {
      const result = await service.sync(currentOwner);
      if (ownerRef.current === currentOwner) setItems(service.snapshot);
      if (result.synced > 0) {
        if (ownerRef.current === currentOwner) setLastSynced(result.synced);
        void queryClient.invalidateQueries({ queryKey: ["driver"] });
      }
    } catch {
      // Storage failures keep the in-memory queue for a later retry.
    } finally {
      setSyncing(false);
    }
  }, [queryClient]);

  useEffect(() => {
    if (!ready || !owner || offline) return;
    void syncNow();
  }, [offline, owner, ready, syncNow]);

  const submitEvent = useCallback<OfflineQueueContextValue["submitEvent"]>(
    async (waybillNo, input) => {
      const currentOwner = ownerRef.current;
      if (!currentOwner) throw new Error("not signed in");
      const service = serviceRef.current!;
      if (!onlineNow()) {
        await service.enqueueEvent(currentOwner, waybillNo, input);
        if (ownerRef.current === currentOwner) setItems(service.snapshot);
        return "queued";
      }
      try {
        await apiRef.current.driver.addEvent(waybillNo, input);
        return "sent";
      } catch (error) {
        if (!shouldEnqueueError(error)) throw error;
        await service.enqueueEvent(currentOwner, waybillNo, input);
        if (ownerRef.current === currentOwner) setItems(service.snapshot);
        return "queued";
      }
    },
    [],
  );

  const submitPod = useCallback<OfflineQueueContextValue["submitPod"]>(
    async (waybillNo, input) => {
      const currentOwner = ownerRef.current;
      if (!currentOwner) throw new Error("not signed in");
      const service = serviceRef.current!;
      if (!onlineNow()) {
        await service.enqueuePod(currentOwner, waybillNo, input);
        if (ownerRef.current === currentOwner) setItems(service.snapshot);
        return "queued";
      }
      try {
        await apiRef.current.driver.uploadPod(waybillNo, input);
        return "sent";
      } catch (error) {
        if (!shouldEnqueueError(error)) throw error;
        await service.enqueuePod(currentOwner, waybillNo, input);
        if (ownerRef.current === currentOwner) setItems(service.snapshot);
        return "queued";
      }
    },
    [],
  );

  const retryItem = useCallback(
    async (id: string) => {
      const currentOwner = ownerRef.current;
      if (!currentOwner) return;
      const service = serviceRef.current!;
      await service.retry(currentOwner, id);
      if (ownerRef.current === currentOwner) setItems(service.snapshot);
      if (onlineNow()) void syncNow();
    },
    [syncNow],
  );

  const removeItem = useCallback(async (id: string) => {
    const currentOwner = ownerRef.current;
    if (!currentOwner) return;
    const service = serviceRef.current!;
    await service.remove(currentOwner, id);
    if (ownerRef.current === currentOwner) setItems(service.snapshot);
  }, []);

  const dismissLastSynced = useCallback(() => setLastSynced(0), []);

  const value = useMemo<OfflineQueueContextValue>(
    () => ({
      items,
      pendingCount: items.filter((item) => item.status === "pending").length,
      failedItems: items.filter((item) => item.status === "failed"),
      offline,
      syncing,
      lastSynced,
      submitEvent,
      submitPod,
      syncNow,
      retryItem,
      removeItem,
      dismissLastSynced,
    }),
    [
      dismissLastSynced,
      items,
      lastSynced,
      offline,
      removeItem,
      retryItem,
      submitEvent,
      submitPod,
      syncNow,
      syncing,
    ],
  );

  return <OfflineQueueContext.Provider value={value}>{children}</OfflineQueueContext.Provider>;
}

export function useOfflineQueue(): OfflineQueueContextValue {
  const value = useContext(OfflineQueueContext);
  if (!value) throw new Error("useOfflineQueue must be used inside OfflineQueueProvider");
  return value;
}
