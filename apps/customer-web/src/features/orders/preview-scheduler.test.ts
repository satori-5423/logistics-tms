import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPreviewScheduler } from "./preview-scheduler.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createPreviewScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const calls: string[] = [];
    const pending: Deferred<string>[] = [];
    const results: string[] = [];
    const errors: number[] = [];
    let loading = 0;
    const scheduler = createPreviewScheduler<string, string>({
      delay: 500,
      run: (input) => {
        calls.push(input);
        const next = deferred<string>();
        pending.push(next);
        return next.promise;
      },
      onLoading: () => {
        loading += 1;
      },
      onResult: (result) => results.push(result),
      onError: () => errors.push(1),
    });
    return { scheduler, calls, pending, results, errors, loadingCount: () => loading };
  }

  it("debounces rapid input changes", () => {
    const { scheduler, calls, pending, results } = setup();
    scheduler.schedule("a");
    scheduler.schedule("b");
    scheduler.schedule("c");
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual(["c"]);
    pending[0]!.resolve("quote-c");
    return pending[0]!.promise.then(() => expect(results).toEqual(["quote-c"]));
  });

  it("drops stale responses", async () => {
    const { scheduler, calls, pending, results } = setup();
    scheduler.schedule("a");
    vi.advanceTimersByTime(500);
    scheduler.schedule("b");
    vi.advanceTimersByTime(500);
    expect(calls).toEqual(["a", "b"]);
    pending[0]!.resolve("quote-a");
    await pending[0]!.promise;
    expect(results).toEqual([]);
    pending[1]!.resolve("quote-b");
    await pending[1]!.promise;
    expect(results).toEqual(["quote-b"]);
  });

  it("ignores results after cancel", async () => {
    const { scheduler, pending, results } = setup();
    scheduler.schedule("a");
    vi.advanceTimersByTime(500);
    scheduler.cancel();
    pending[0]!.resolve("quote-a");
    await pending[0]!.promise;
    expect(results).toEqual([]);
  });

  it("reports errors only for the current generation", async () => {
    const { scheduler, pending, errors } = setup();
    scheduler.schedule("a");
    vi.advanceTimersByTime(500);
    pending[0]!.reject(new Error("boom"));
    await pending[0]!.promise.catch(() => undefined);
    expect(errors).toHaveLength(1);
  });
});
