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

function isValidLogoUrl(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//");
  if (value.startsWith("http://") || value.startsWith("https://")) {
    try {
      const url = new URL(value);
      return Boolean(url.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

const PrimaryColor = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, "primaryColor must be a hex color like #1A2B3C")
  .transform((value) => value.toUpperCase());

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
    brandName: z.string().trim().min(1).max(100).nullable().optional(),
    logoUrl: z
      .string()
      .trim()
      .max(500)
      .refine(isValidLogoUrl, "logoUrl must be a relative path or http(s) URL")
      .nullable()
      .optional(),
    primaryColor: PrimaryColor.nullable().optional(),
    supportNote: z.string().trim().max(500).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "at least one field is required");

interface TenantSettingsRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  brand_name: string | null;
  logo_url: string | null;
  primary_color: string | null;
  support_note: string | null;
}

interface PublicBrandingRow {
  slug: string;
  name: string;
  brand_name: string | null;
  logo_url: string | null;
  primary_color: string | null;
  support_note: string | null;
}

const TENANT_COLUMNS = `id, slug, name, timezone, currency, locale,
  brand_name, logo_url, primary_color, support_note`;

function nullableString(value: unknown): string | null {
  return value == null ? null : String(value);
}

function mapSettings(row: TenantSettingsRow) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    timezone: String(row.timezone),
    currency: String(row.currency),
    locale: String(row.locale),
    brandName: nullableString(row.brand_name),
    logoUrl: nullableString(row.logo_url),
    primaryColor: nullableString(row.primary_color),
    supportNote: nullableString(row.support_note),
  };
}

/** Current tenant profile, branding settings and public branding lookup. */
export function registerTenantSettingsRoutes(app: FastifyInstance, ctx: ModuleContext): void {
  app.get(
    "/api/v1/platform/tenant",
    { preHandler: [requirePermission("platform:admin")] },
    async (request) => {
      const principal = principalOf(request);
      const { rows } = await ctx.db.query<TenantSettingsRow>(
        `select ${TENANT_COLUMNS}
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

      const values: unknown[] = [principal.tenantId];
      const updates: string[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        updates.push(`${column} = $${values.length}`);
      };
      if (input.name !== undefined) add("name", input.name);
      if (input.timezone !== undefined) add("timezone", input.timezone);
      if (input.currency !== undefined) add("currency", input.currency);
      if (input.locale !== undefined) add("locale", input.locale);
      if (input.brandName !== undefined) add("brand_name", input.brandName);
      if (input.logoUrl !== undefined) add("logo_url", input.logoUrl);
      if (input.primaryColor !== undefined) add("primary_color", input.primaryColor);
      if (input.supportNote !== undefined) add("support_note", input.supportNote);
      if (updates.length === 0) {
        throw new AppError("VALIDATION_FAILED", "at least one field is required");
      }

      const { rows } = await ctx.db.query<TenantSettingsRow>(
        `update platform.tenant
            set ${updates.join(", ")}
          where id = $1
          returning ${TENANT_COLUMNS}`,
        values,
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

  app.get("/api/v1/public/branding", async (_request, reply) => {
    const { rows } = await ctx.db.query<PublicBrandingRow>(
      `select slug, name, brand_name, logo_url, primary_color, support_note
         from platform.tenant
        where id = $1`,
      [ctx.config.defaultTenantId],
    );
    const row = rows[0];
    if (!row) throw new AppError("NOT_FOUND", "tenant not found");
    reply.header("cache-control", "public, max-age=60");
    return {
      tenantSlug: String(row.slug),
      brandName: row.brand_name == null ? String(row.name) : String(row.brand_name),
      logoUrl: nullableString(row.logo_url),
      primaryColor: nullableString(row.primary_color),
      supportNote: nullableString(row.support_note),
    };
  });
}
