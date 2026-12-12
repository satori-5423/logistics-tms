import type { ReactNode } from "react";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

export interface A11yViolation {
  id: string;
  impact?: string | null;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: Array<{
    html: string;
    target: unknown;
    failureSummary?: string;
  }>;
}

export interface A11yRunOptions {
  runOnly?: unknown;
  rules?: Record<string, { enabled: boolean }>;
  [key: string]: unknown;
}

interface AxeApi {
  run: (context: Document | Element, options?: A11yRunOptions) => Promise<{
    violations: A11yViolation[];
  }>;
}

const BOUND_GLOBAL_FUNCTIONS = new Set([
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
]);

const DOM_GLOBAL_KEYS = [
  "window",
  "self",
  "document",
  "navigator",
  "Node",
  "NodeList",
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLAnchorElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "SVGElement",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "MutationObserver",
  "ResizeObserver",
  "localStorage",
  "sessionStorage",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const;

function documentShell(body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Accessibility audit</title></head><body>${body}</body></html>`;
}

function wrapBody(html: string): string {
  return /<main[\s>]/i.test(html) ? html : `<main>${html}</main>`;
}

function mergeOptions(options: A11yRunOptions = {}): A11yRunOptions {
  return {
    ...options,
    rules: {
      "color-contrast": { enabled: false },
      ...(options.rules ?? {}),
    },
  };
}

function installDomGlobals(window: Window): () => void {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of DOM_GLOBAL_KEYS) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const raw = (window as unknown as Record<string, unknown>)[key];
    if (raw === undefined) continue;
    const value =
      BOUND_GLOBAL_FUNCTIONS.has(key) && typeof raw === "function"
        ? raw.bind(window)
        : raw;
    try {
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: true,
        value,
      });
    } catch {
      // Preserve non-configurable Node globals when overriding is not possible.
    }
  }
  return () => {
    for (const [key, descriptor] of saved) {
      try {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      } catch {
        // Best-effort cleanup of temporary jsdom globals.
      }
    }
  };
}

async function runAxe(document: Document, options: A11yRunOptions = {}): Promise<A11yViolation[]> {
  const view = document.defaultView as (Window & { axe?: AxeApi; eval(code: string): unknown }) | null;
  if (!view) throw new Error("A11y audit requires a document with a defaultView");
  if (!view.axe) view.eval(axe.source);
  if (!view.axe) throw new Error("Failed to initialize axe-core in the audit document");
  const results = await view.axe.run(document, mergeOptions(options));
  return results.violations;
}

/**
 * Audits a rendered HTML fragment in an isolated jsdom document. The fragment is
 * wrapped in a valid page shell with lang/title and a main landmark; layout
 * dependent color-contrast checks are disabled by default. Returns axe violations.
 */
export async function auditHtml(
  html: string,
  options: A11yRunOptions = {},
): Promise<A11yViolation[]> {
  const dom = new JSDOM(documentShell(wrapBody(html)), {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  try {
    return await runAxe(dom.window.document, options);
  } finally {
    dom.window.close();
  }
}

/** Renders a React tree to static markup, then audits it with axe in jsdom. */
export async function auditElement(
  element: ReactNode,
  options: A11yRunOptions = {},
): Promise<A11yViolation[]> {
  return auditHtml(renderToStaticMarkup(element), options);
}

export interface A11yMountOptions {
  url?: string;
}

export interface A11yMount {
  container: HTMLElement;
  document: Document;
  window: Window;
  audit(options?: A11yRunOptions): Promise<A11yViolation[]>;
  cleanup(): Promise<void>;
}

/**
 * Mounts a React element with createRoot + act into a temporary jsdom document.
 * Temporary jsdom globals are installed for the mount and restored by cleanup().
 */
export async function mountForA11y(
  element: ReactNode,
  options: A11yMountOptions = {},
): Promise<A11yMount> {
  const dom = new JSDOM(documentShell('<main id="root"></main>'), {
    url: options.url ?? "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const restoreGlobals = installDomGlobals(dom.window as unknown as Window);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  type ActFn = (callback: () => void | Promise<void>) => Promise<void> | void;
  let unmountRoot: (() => Promise<void>) | null = null;
  try {
    const [{ createRoot }, { act }] = await Promise.all([
      import("react-dom/client"),
      import("react"),
    ]);
    const actFn = act as unknown as ActFn;
    const container = dom.window.document.getElementById("root");
    if (!(container instanceof dom.window.HTMLElement)) {
      throw new Error("A11y mount root element missing");
    }
    const root = createRoot(container);
    await actFn(async () => {
      root.render(element);
    });
    unmountRoot = async () => {
      await actFn(async () => {
        root.unmount();
      });
    };
    return {
      container,
      document: dom.window.document,
      window: dom.window as unknown as Window,
      audit: (auditOptions = {}) => runAxe(dom.window.document, auditOptions),
      cleanup: async () => {
        try {
          await unmountRoot?.();
        } finally {
          if (previousActEnvironment === undefined) delete globals.IS_REACT_ACT_ENVIRONMENT;
          else globals.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
          restoreGlobals();
          dom.window.close();
        }
      },
    };
  } catch (error) {
    if (previousActEnvironment === undefined) delete globals.IS_REACT_ACT_ENVIRONMENT;
    else globals.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    restoreGlobals();
    dom.window.close();
    throw error;
  }
}
