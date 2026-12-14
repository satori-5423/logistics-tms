export interface FaultRule {
  point: string;
  match?: string;
  failCount?: number;
  message?: string;
}

export interface FaultDecision {
  inject: boolean;
  message: string;
}

export interface FaultInjector {
  consume(point: string, context?: string): FaultDecision;
}

interface RuleState {
  point: string;
  match?: string;
  remaining: number;
  message?: string;
}

const INVALID_CONFIG_WARNING = "FAULT_INJECTION configuration is invalid and will be ignored";

function warnInvalid(): null {
  console.warn(INVALID_CONFIG_WARNING);
  return null;
}

function parseRule(value: unknown): FaultRule | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;

  if (typeof raw["point"] !== "string") return null;
  const point = raw["point"].trim();
  if (!point) return null;

  let match: string | undefined;
  if (raw["match"] !== undefined && raw["match"] !== null) {
    if (typeof raw["match"] !== "string") return null;
    match = raw["match"].trim() || undefined;
  }

  let failCount = 1;
  if (raw["failCount"] !== undefined) {
    if (
      typeof raw["failCount"] !== "number" ||
      !Number.isInteger(raw["failCount"]) ||
      raw["failCount"] < 1
    ) {
      return null;
    }
    failCount = raw["failCount"];
  }

  let message: string | undefined;
  if (raw["message"] !== undefined && raw["message"] !== null) {
    if (typeof raw["message"] !== "string") return null;
    message = raw["message"].trim() || undefined;
  }

  return {
    point,
    ...(match === undefined ? {} : { match }),
    failCount,
    ...(message === undefined ? {} : { message }),
  };
}

/**
 * Parse the FAULT_INJECTION JSON array. Invalid configuration is ignored
 * fail-safe so a bad environment variable never prevents service start.
 */
export function parseFaultInjection(raw?: string | null): FaultRule[] {
  if (raw == null || raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnInvalid();
    return [];
  }
  if (!Array.isArray(parsed)) {
    warnInvalid();
    return [];
  }
  const rules: FaultRule[] = [];
  for (const entry of parsed) {
    const rule = parseRule(entry);
    if (!rule) {
      warnInvalid();
      return [];
    }
    rules.push(rule);
  }
  return rules;
}

/** Create an isolated injector instance with its own remaining rule counters. */
export function createFaultInjector(rules: FaultRule[]): FaultInjector {
  const states: RuleState[] = rules.map((rule) => ({
    point: rule.point,
    ...(rule.match ? { match: rule.match } : {}),
    remaining: rule.failCount ?? 1,
    ...(rule.message ? { message: rule.message } : {}),
  }));

  return {
    consume(point: string, context?: string): FaultDecision {
      for (const state of states) {
        if (state.point !== point) continue;
        if (state.match !== undefined && state.match !== context) continue;
        if (state.remaining <= 0) continue;
        state.remaining -= 1;
        return {
          inject: true,
          message: state.message ?? `injected fault at ${point}`,
        };
      }
      return { inject: false, message: "" };
    },
  };
}
