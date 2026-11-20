import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ModuleContext } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { parseBody, principalOf, requirePermission } from "./http.ts";

const SUPPORTED_LOCALES = ["en", "zh-CN", "ja"] as const;

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const TenantSettingsInput = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidTimezone, "invalid timezone")
      .optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, "currency must be a three-letter uppercase code")
      .optional(),
    locale: z.enum(SUPPORTED_LOCALES).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");

interface TenantSettingsRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

function mapSettings(row: TenantSettingsRow) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    timezone: String(row.timezone),
    currency: String(row.currency),
    locale: String(row.locale),
  };
}

/** Current tenant profile and locale defaults. */
export function registerTenantSettingsRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/platform/tenant",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<TenantSettingsRow>(
        `select id, slug, name, timezone, currency, locale
           from platform.tenant
          where id = $1`,
        [principal.tenantId],
      );
      const row = rows[0];
      if (!row) throw new AppError("NOT_FOUND", "tenant not found");
      return mapSettings(row);
    },
  );

  app.patch(
    "/api/v1/platform/tenant",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const input = parseBody(TenantSettingsInput, request.body);
      const { rows } = await ctx.db.query<TenantSettingsRow>(
        `update platform.tenant
            set name = coalesce($2, name),
                timezone = coalesce($3, timezone),
                currency = coalesce($4, currency),
                locale = coalesce($5, locale)
          where id = $1
          returning id, slug, name, timezone, currency, locale`,
        [
          principal.tenantId,
          input.name ?? null,
          input.timezone ?? null,
          input.currency ?? null,
          input.locale ?? null,
        ],
      );
      const row = rows[0];
      if (!row) throw new AppError("NOT_FOUND", "tenant not found");

      const settings = mapSettings(row);
      await ctx.ports.audit.record({
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "tenant.settings.update",
        entity: "tenant",
        entityId: principal.tenantId,
        data: settings,
      });
      return settings;
    },
  );
}
