import { describe, expect, it, vi } from "vitest";
import { withRefreshRetry } from "./apiRetry.ts";

function unauthorized(): Error & { status: number } {
  return Object.assign(new Error("unauthorized"), { status: 401 });
}

describe("withRefreshRetry", () => {
  it("refreshes once and retries the original call", async () => {
    const list = vi.fn().mockRejectedValueOnce(unauthorized()).mockResolvedValueOnce({ items: [1] });
    const api = { orders: { list } };
    const refresh = vi.fn().mockResolvedValue(true);

    const wrapped = withRefreshRetry(api, refresh);
    await expect(wrapped.orders.list()).resolves.toEqual({ items: [1] });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("throws the original error when the refresh fails", async () => {
    const error = unauthorized();
    const list = vi.fn().mockRejectedValue(error);
    const api = { orders: { list } };
    const refresh = vi.fn().mockResolvedValue(false);

    const wrapped = withRefreshRetry(api, refresh);
    await expect(wrapped.orders.list()).rejects.toBe(error);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("does not refresh non-401 errors", async () => {
    const error = new Error("boom");
    const api = { orders: { list: vi.fn().mockRejectedValue(error) } };
    const refresh = vi.fn().mockResolvedValue(true);

    const wrapped = withRefreshRetry(api, refresh);
    await expect(wrapped.orders.list()).rejects.toBe(error);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("honours shouldRetry for session bootstrap calls", async () => {
    const error = unauthorized();
    const login = vi.fn().mockRejectedValue(error);
    const api = { auth: { login } };
    const refresh = vi.fn().mockResolvedValue(true);

    const wrapped = withRefreshRetry(api, refresh, {
      shouldRetry: (path) => !(path[0] === "auth" && path[1] === "login"),
    });
    await expect(wrapped.auth.login()).rejects.toBe(error);
    expect(refresh).not.toHaveBeenCalled();
  });
});
