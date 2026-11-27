import type { AppConfig } from "@logistics/contracts";

const DEFAULT_UPLOAD_DIR = "var/uploads";
const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001";
export const DEFAULT_TENANT_SLUG = "demo";

const DEV_JWT_SECRET = "dev-only-change-me-0123456789abcdef0123456789abcdef";

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env["NODE_ENV"] ?? "development";
  const configuredJwtSecret = env["JWT_SECRET"];
  const jwtSecret = configuredJwtSecret ?? DEV_JWT_SECRET;
  if (
    nodeEnv === "production" &&
    (!configuredJwtSecret ||
      configuredJwtSecret === DEV_JWT_SECRET ||
      configuredJwtSecret.length < 32)
  ) {
    throw new Error(
      "JWT_SECRET must be set to a non-default value of at least 32 characters in production",
    );
  }

  return {
    nodeEnv,
    apiPort: Number(env["API_PORT"] ?? 18082),
    databaseUrl:
      env["DATABASE_URL"] ??
      "postgres://logistics_app:logistics_dev_pw@127.0.0.1:5432/logistics",
    jwtSecret,
    defaultTenantId: env["DEFAULT_TENANT_ID"] ?? DEFAULT_TENANT_ID,
    defaultTenantSlug: env["DEFAULT_TENANT_SLUG"] ?? DEFAULT_TENANT_SLUG,
    corsOrigins: (env["CORS_ORIGINS"] ?? "http://127.0.0.1:18080,http://127.0.0.1:18081,http://localhost:18080,http://localhost:18081")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    publicTrackingEnabled: (env["PUBLIC_TRACKING_ENABLED"] ?? "true") !== "false",
    uploadDir: env["UPLOAD_DIR"] ?? DEFAULT_UPLOAD_DIR,
    maxUploadBytes: Number(env["MAX_UPLOAD_BYTES"] ?? DEFAULT_MAX_UPLOAD_BYTES),
  };
}
