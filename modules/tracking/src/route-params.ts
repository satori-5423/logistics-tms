import { AppError, IdSchema } from "@logistics/contracts";

/**
 * Parse a uuid path parameter. Invalid values are hidden behind the same 404
 * as missing resources, so they never reach Postgres as a malformed uuid
 * (which would surface as a 500).
 */
export function requireUuidParam(value: string, notFoundMessage: string): string {
  const parsed = IdSchema.safeParse(value);
  if (!parsed.success) throw new AppError("NOT_FOUND", notFoundMessage);
  return parsed.data;
}
