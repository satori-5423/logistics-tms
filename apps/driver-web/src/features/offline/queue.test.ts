import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@logistics/api-client";
import { OfflineQueueService, queueOwner } from "./queue.ts";
import { MemoryQueueStorage } from "./storage.ts";

const ownerA = "tenant-a:user-a";
const ownerB = "tenant-a:user-b";
const ownerC = "tenant-b:user-a";

function memoryStorage(initial?: ConstructorParameters<typeof MemoryQueueStorage>[0]) {
  return new MemoryQueueStorage(initial);
}

function idFactory() {
  let next = 0;
  return () => `id-${++next}`;
}

function eventInput(note: string) {
  return { status: "IN_TRANSIT" as const, note, occurredAt: "2026-12-15T08:00:00.000Z" };
}

describe("queueOwner", () => {
  it("scopes by tenant and user", () => {
    expect(queueOwner({ tenantId: "t1", userId: "u1" })).toBe("t1:u1");
    expect(queueOwner({ tenantId: "t1", userId: "u2" })).toBe("t1:u2");
    expect(queueOwner({ tenantId: "t2", userId: "u1" })).toBe("t2:u1");
  });
});

describe("OfflineQueueService enqueue", () => {
  it("enqueues events and POD blobs with metadata and owner", async () => {
    const storage = memoryStorage();
    const service = new OfflineQueueService(storage, {
      execute: vi.fn(async () => undefined),
      now: () => 1000,
      makeId: idFactory(),
    });
    const file = new Blob(["pod"], { type: "image/jpeg" });
    const event = await service.enqueueEvent(ownerA, "WB-1", eventInput("loaded"));
    const pod = await service.enqueuePod(ownerA, "WB-2", {
      file,
      filename: "pod.jpg",
      kind: "PHOTO",
      note: "signed",
      receivedBy: "Li",
    });

    expect(event).toMatchObject({
      id: "id-1",
      owner: ownerA,
      createdAt: 1000,
      attempts: 0,
      status: "pending",
      payload: { type: "event", waybillNo: "WB-1", input: eventInput("loaded") },
    });
    expect(pod).toMatchObject({
      id: "id-2",
      owner: ownerA,
      createdAt: 1001,
      status: "pending",
      payload: {
        type: "pod",
        waybillNo: "WB-2",
        filename: "pod.jpg",
        kind: "PHOTO",
        note: "signed",
        receivedBy: "Li",
      },
    });
    expect((pod.payload as { file: Blob }).file).toBe(file);
    expect((await storage.list()).map((entry) => entry.id)).toEqual(["id-1", "id-2"]);
  });

  it("recovers queued items for the same owner", async () => {
    const storage = memoryStorage();
    const first = new OfflineQueueService(storage, {
      execute: vi.fn(async () => undefined),
      now: () => 100,
      makeId: idFactory(),
    });
    await first.enqueueEvent(ownerA, "WB-1", eventInput("one"));
    await first.enqueueEvent(ownerA, "WB-2", eventInput("two"));

    const second = new OfflineQueueService(storage, {
      execute: vi.fn(async () => undefined),
    });
    const restored = await second.load(ownerA);
    expect(restored.map((item) => item.payload.waybillNo)).toEqual(["WB-1", "WB-2"]);
    expect(restored.every((item) => item.owner === ownerA)).toBe(true);
  });
});

describe("OfflineQueueService owner isolation", () => {
  it("keeps A's items hidden while B is active and still there when switching back", async () => {
    const storage = memoryStorage();
    const execute = vi.fn(async () => undefined);
    const service = new OfflineQueueService(storage, {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });

    await service.enqueueEvent(ownerA, "WB-A", eventInput("for A"));
    expect((await service.load(ownerB)).map((item) => item.payload.waybillNo)).toEqual([]);

    await service.enqueueEvent(ownerB, "WB-B", eventInput("for B"));
    expect(service.snapshot.map((item) => item.payload.waybillNo)).toEqual(["WB-B"]);

    const backToA = await service.load(ownerA);
    expect(backToA.map((item) => item.owner)).toEqual([ownerA]);
    expect(backToA.map((item) => item.payload.waybillNo)).toEqual(["WB-A"]);
  });

  it("syncs only the requested owner's items", async () => {
    const calls: string[] = [];
    const service = new OfflineQueueService(memoryStorage(), {
      execute: async (payload) => {
        calls.push(payload.waybillNo);
      },
      now: () => 100,
      makeId: idFactory(),
    });
    await service.enqueueEvent(ownerA, "WB-A", eventInput("A"));
    await service.enqueueEvent(ownerB, "WB-B", eventInput("B"));
    await service.enqueueEvent(ownerC, "WB-C", eventInput("C"));

    await expect(service.sync(ownerB)).resolves.toEqual({ synced: 1, stopped: false });
    expect(calls).toEqual(["WB-B"]);
    await service.load(ownerB);
    expect(service.snapshot).toEqual([]);

    await service.load(ownerA);
    expect(service.snapshot.map((item) => item.payload.waybillNo)).toEqual(["WB-A"]);
    await expect(service.sync(ownerA)).resolves.toEqual({ synced: 1, stopped: false });
    expect(calls).toEqual(["WB-B", "WB-A"]);

    await service.load(ownerC);
    expect(service.snapshot.map((item) => item.payload.waybillNo)).toEqual(["WB-C"]);
  });

  it("does not let another owner retry or remove A's item", async () => {
    const storage = memoryStorage();
    const execute = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new ApiError(400, null));
    const service = new OfflineQueueService(storage, {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });
    const item = await service.enqueueEvent(ownerA, "WB-A", eventInput("A"));
    await service.sync(ownerA);
    expect(service.snapshot[0].status).toBe("failed");

    await service.load(ownerB);
    await service.retry(ownerB, item.id);
    await service.remove(ownerB, item.id);

    const back = await service.load(ownerA);
    expect(back).toEqual([
      expect.objectContaining({ id: item.id, owner: ownerA, status: "failed" }),
    ]);
  });
});

describe("OfflineQueueService sync", () => {
  it("sends pending items in FIFO order and removes them", async () => {
    const calls: string[] = [];
    const service = new OfflineQueueService(memoryStorage(), {
      execute: async (payload) => {
        calls.push(`${payload.type}:${payload.waybillNo}`);
      },
      now: () => 100,
      makeId: idFactory(),
    });
    await service.enqueueEvent(ownerA, "WB-1", eventInput("one"));
    await service.enqueuePod(ownerA, "WB-2", {
      file: new Blob(["pod"]),
      filename: "pod.jpg",
      kind: "PHOTO",
    });
    await service.enqueueEvent(ownerA, "WB-3", eventInput("three"));

    const result = await service.sync(ownerA);
    expect(result).toEqual({ synced: 3, stopped: false });
    expect(calls).toEqual(["event:WB-1", "pod:WB-2", "event:WB-3"]);
    expect(service.snapshot).toEqual([]);
  });

  it("keeps pending items and stops the round on network or 5xx errors", async () => {
    const execute = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new ApiError(503, null));
    const service = new OfflineQueueService(memoryStorage(), {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });
    await service.enqueueEvent(ownerA, "WB-1", eventInput("one"));
    await service.enqueueEvent(ownerA, "WB-2", eventInput("two"));

    const first = await service.sync(ownerA);
    expect(first).toEqual({ synced: 0, stopped: true });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(service.snapshot).toEqual([
      expect.objectContaining({ status: "pending", attempts: 1, lastError: "TypeError" }),
      expect.objectContaining({ status: "pending", attempts: 0 }),
    ]);

    execute.mockRejectedValueOnce(new ApiError(503, null));
    const second = await service.sync(ownerA);
    expect(second).toEqual({ synced: 0, stopped: true });
    expect(service.snapshot[0]).toMatchObject({
      status: "pending",
      attempts: 2,
      lastError: "503 INTERNAL",
    });
  });

  it("marks other 4xx responses as failed and continues FIFO", async () => {
    const execute = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new ApiError(422, { error: { code: "VALIDATION_FAILED", message: "bad" } }))
      .mockResolvedValueOnce(undefined);
    const service = new OfflineQueueService(memoryStorage(), {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });
    await service.enqueueEvent(ownerA, "WB-1", eventInput("bad"));
    await service.enqueueEvent(ownerA, "WB-2", eventInput("good"));

    const result = await service.sync(ownerA);
    expect(result).toEqual({ synced: 1, stopped: false });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(service.snapshot).toEqual([
      expect.objectContaining({
        status: "failed",
        attempts: 1,
        lastError: "422 VALIDATION_FAILED",
      }),
    ]);
  });

  it("treats 408 and 429 as transient and keeps pending", async () => {
    for (const status of [408, 429]) {
      const service = new OfflineQueueService(memoryStorage(), {
        execute: vi.fn(async () => {
          throw new ApiError(status, null);
        }),
      });
      await service.enqueueEvent(ownerA, "WB-1", eventInput("one"));
      expect(await service.sync(ownerA)).toEqual({ synced: 0, stopped: true });
      expect(service.snapshot[0]).toMatchObject({ status: "pending", attempts: 1 });
    }
  });

  it("is single-flight per owner while a sync is running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi.fn(async () => {
      await gate;
    });
    const service = new OfflineQueueService(memoryStorage(), {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });
    await service.enqueueEvent(ownerA, "WB-1", eventInput("one"));

    const first = service.sync(ownerA);
    const second = service.sync(ownerA);
    expect(first).toBe(second);
    release();
    await expect(first).resolves.toEqual({ synced: 1, stopped: false });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("can retry or remove failed items", async () => {
    const execute = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new ApiError(400, null))
      .mockResolvedValueOnce(undefined);
    const service = new OfflineQueueService(memoryStorage(), {
      execute,
      now: () => 100,
      makeId: idFactory(),
    });
    const item = await service.enqueueEvent(ownerA, "WB-1", eventInput("one"));
    await service.sync(ownerA);
    expect(service.snapshot[0].status).toBe("failed");

    await service.retry(ownerA, item.id);
    expect(service.snapshot[0]).toMatchObject({ status: "pending", lastError: undefined });
    await expect(service.sync(ownerA)).resolves.toEqual({ synced: 1, stopped: false });
    expect(service.snapshot).toEqual([]);

    const removed = await service.enqueueEvent(ownerA, "WB-2", eventInput("two"));
    await service.remove(ownerA, removed.id);
    expect(service.snapshot).toEqual([]);
  });
});
