import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import ErrorBoundary from "./ErrorBoundary.tsx";

describe("ErrorBoundary", () => {
  it("turns thrown values into state errors", () => {
    const error = new Error("boom");
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ error });
    expect(ErrorBoundary.getDerivedStateFromError("oops").error?.message).toBe("oops");
  });

  it("renders children while healthy", () => {
    const boundary = new ErrorBoundary({ children: <span>healthy</span> });
    const html = renderToStaticMarkup(boundary.render() as ReactElement);
    expect(html).toContain("healthy");
  });

  it("renders a custom fallback with the error and retry callback", () => {
    const error = new Error("boom");
    const fallback = vi.fn((value: Error) => <span>{value.message}</span>);
    const boundary = new ErrorBoundary({ children: null, fallback });
    boundary.state = { error };

    const html = renderToStaticMarkup(boundary.render() as ReactElement);
    expect(html).toContain("boom");
    expect(fallback).toHaveBeenCalledWith(error, expect.any(Function));
  });

  it("reports errors and invokes onRetry when reset", () => {
    const error = new Error("boom");
    const onError = vi.fn();
    const onRetry = vi.fn();
    const boundary = new ErrorBoundary({ children: null, onError, onRetry });
    boundary.componentDidCatch(error, { componentStack: "\n    at Test" });
    expect(onError).toHaveBeenCalledWith(error, { componentStack: "\n    at Test" });

    const setState = vi.spyOn(boundary, "setState").mockImplementation(() => undefined);
    boundary.reset();
    expect(setState).toHaveBeenCalledWith({ error: null });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
