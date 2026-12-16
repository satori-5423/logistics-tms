export { platformModule, default } from "./module.ts";
export { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG, loadConfigFromEnv } from "./config.ts";
export { bootstrap, discoverModules, moduleNameOf } from "./bootstrap.ts";
export { createPlatformService } from "./service.ts";
export type { PlatformService, UserRow } from "./service.ts";
export { PlatformPortService } from "./ports.ts";
export {
  parseBody,
  parseQuery,
  principalOf,
  requireAuth,
  requireCustomer,
  requirePermission,
  tenantOf,
} from "./http.ts";
export { OutboxEventBus } from "./outbox.ts";
export { withTransaction } from "./tx.ts";
export { SlidingWindowRateLimiter } from "./rate-limit.ts";
export type { RateLimitDecision, SlidingWindowOptions } from "./rate-limit.ts";
export {
  assertDriverAssigned,
  compareText,
  csvCell,
  csvRow,
  currencyFractionDigits,
  dateOnly,
  driverWaybillNotFound,
  fitPdfText,
  formatMinorMoney,
  isUniqueViolation,
  iso,
  isoOrNull,
  latin1Text,
  parseId,
  recordAudit,
  sendCsv,
} from "./utils.ts";
export type { PdfTextMeasurer } from "./utils.ts";
export { hashPassword, verifyPassword } from "./password.ts";
export { createFaultInjector, parseFaultInjection } from "./fault-injection.ts";
export type { FaultDecision, FaultInjector, FaultRule } from "./fault-injection.ts";
