export const RoleSchema = [
  "admin",
  "staff",
  "warehouse",
  "finance",
  "customer",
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
  "files:read",
  "files:write",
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
    "files:read",
    "files:write",
  ],
  warehouse: [
    "mdm:read",
    "orders:read",
    "warehouse:read",
    "warehouse:write",
    "tracking:read",
    "tracking:write",
    "files:read",
    "files:write",
  ],
  finance: ["mdm:read", "orders:read", "billing:read", "billing:write", "files:read"],
  customer: [],
};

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
