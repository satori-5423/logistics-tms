import { AppError } from "@logistics/contracts";

/**
 * AppError with the quota-specific public code and HTTP status. The contracts
 * error enum has no QUOTA_EXCEEDED yet, so the runtime properties are adjusted
 * without changing the shared contract.
 */
export class QuotaExceededError extends AppError {
  constructor(message = "storage quota exceeded") {
    super("UNPROCESSABLE", message);
    Object.defineProperty(this, "code", { value: "QUOTA_EXCEEDED" });
    Object.defineProperty(this, "status", { value: 413 });
  }
}
