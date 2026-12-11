export interface CustomerApiKey {
  id: string;
  name: string;
  prefix: string;
  roles: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type ApiKeyProblem = "required" | "tooLong" | null;

/** The API accepts a display name between 1 and 100 characters. */
export function apiKeyProblem(name: string): ApiKeyProblem {
  const trimmed = name.trim();
  if (!trimmed) return "required";
  if (trimmed.length > 100) return "tooLong";
  return null;
}

export function isApiKeyActive(key: CustomerApiKey): boolean {
  return key.revokedAt === null;
}
