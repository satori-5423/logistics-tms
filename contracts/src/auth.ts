import { z } from "zod";
import { IdSchema } from "./common.ts";

export const RoleSchema = [
  "admin",
  "staff",
  "warehouse",
  "finance",
  "customer",
  "partner",
  "driver",
  "integration",
] as const;
export type Role = (typeof RoleSchema)[number];

export const PermissionSchema = [
  "platform:admin",
  "mdm:read",
  "mdm:write",
  "orders:read",
  "orders:write",
  "warehouse:read",
  "warehouse:write",
  "transport:read",
  "transport:write",
  "tracking:read",
  "tracking:write",
  "billing:read",
  "billing:write",
  "reporting:read",
  "reporting:write",
  "files:read",
  "files:write",
  "driver:read",
  "driver:write",
  "support:read",
  "support:write",
] as const;
export type Permission = (typeof PermissionSchema)[number];

const ALL: Permission[] = [...PermissionSchema];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: ALL,
  staff: [
    "mdm:read",
    "orders:read",
    "orders:write",
    "warehouse:read",
    "transport:read",
    "transport:write",
    "tracking:read",
    "tracking:write",
    "billing:read",
    "reporting:read",
    "files:read",
    "files:write",
    "support:read",
    "support:write",
  ],
  warehouse: [
    "mdm:read",
    "orders:read",
    "warehouse:read",
    "warehouse:write",
    "transport:read",
    "tracking:read",
    "tracking:write",
    "files:read",
    "files:write",
  ],
  finance: [
    "mdm:read",
    "orders:read",
    "billing:read",
    "billing:write",
    "reporting:read",
    "reporting:write",
    "files:read",
  ],
  customer: [],
  partner: ["tracking:read", "tracking:write"],
  driver: ["driver:read", "driver:write"],
  integration: ["orders:read", "orders:write"],
};

export const PrincipalSchema = z.object({
  userId: IdSchema,
  tenantId: IdSchema,
  username: z.string(),
  roles: z.array(z.enum(RoleSchema)),
  permissions: z.array(z.enum(PermissionSchema)),
  customerId: IdSchema.optional(),
});
export type PrincipalShape = z.infer<typeof PrincipalSchema>;

/**
 * Authenticated caller as resolved from the bearer token. `customerId` is set
 * only for customer portal accounts that have been approved by staff.
 */
export interface Principal {
  userId: string;
  tenantId: string;
  username: string;
  roles: Role[];
  permissions: Permission[];
  customerId?: string;
}

export function permissionsFor(roles: Role[]): Permission[] {
  const out = new Set<Permission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role]) out.add(permission);
  }
  return [...out];
}

export function hasPermission(principal: Principal, permission: Permission): boolean {
  return principal.permissions.includes(permission);
}

declare module "fastify" {
  interface FastifyRequest {
    /** Populated by the API onRequest hook when a valid bearer token exists. */
    principal: Principal | null;
  }
}

/** Permission codes granted to a customer portal account (tenant scoped). */
export const CUSTOMER_PORTAL_PERMISSIONS: Permission[] = [];

export const RefreshTokenInputSchema = z.object({
  refreshToken: z.string().min(1).max(500),
});
export type RefreshTokenInput = z.infer<typeof RefreshTokenInputSchema>;

export const PasswordResetRequestInputSchema = z.object({
  email: z.string().email().max(200),
});
export type PasswordResetRequestInput = z.infer<typeof PasswordResetRequestInputSchema>;

export const PasswordResetConfirmInputSchema = z.object({
  token: z.string().min(1).max(200),
  password: z.string().min(8).max(200),
});
export type PasswordResetConfirmInput = z.infer<typeof PasswordResetConfirmInputSchema>;

export const AuthSessionSchema = z.object({
  token: z.string(),
  refreshToken: z.string(),
  principal: PrincipalSchema,
});
export type AuthSession = z.infer<typeof AuthSessionSchema>;

export const CustomerSummarySchema = z.object({
  id: IdSchema,
  code: z.string(),
  name: z.string(),
});
export type CustomerSummary = z.infer<typeof CustomerSummarySchema>;

export const AuthMeSchema = z.object({
  principal: PrincipalSchema,
  customer: CustomerSummarySchema.nullable(),
});
export type AuthMe = z.infer<typeof AuthMeSchema>;
