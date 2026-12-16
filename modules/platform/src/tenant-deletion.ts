import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

/** Schemas that participate in tenant data deletion. */
export const TENANT_DELETION_SCHEMAS = [
  "platform",
  "mdm",
  "orders",
  "inbound",
  "outbound",
  "transport",
  "tracking",
  "billing",
  "reporting",
] as const;

/** Tables that carry tenant data but are deliberately retained as evidence. */
export const TENANT_DELETION_RETAINED_TABLES = new Set([
  "platform.tenant_deletion_request",
  "platform.audit_log",
]);

export const TENANT_TABLE = "platform.tenant";

interface ExplicitHandler {
  where: string;
  references: string[];
}

/**
 * No-tenant child tables need an explicit predicate. A new no-tenant table in
 * any monitored schema must be catalogued here before deletion is allowed.
 */
export const TENANT_DELETION_NO_TENANT_HANDLERS: Record<string, ExplicitHandler> = {
  "orders.sales_order_line": {
    where: "order_id in (select id from orders.sales_order where tenant_id = $1)",
    references: ["orders.sales_order"],
  },
  "outbound.pick_wave_shipment": {
    where:
      "wave_id in (select id from outbound.pick_wave where tenant_id = $1) " +
      "or shipment_id in (select id from outbound.shipment where tenant_id = $1)",
    references: ["outbound.pick_wave", "outbound.shipment"],
  },
  "platform.notification_preference": {
    where: "user_id in (select id from platform.app_user where tenant_id = $1)",
    references: ["platform.app_user"],
  },
  "platform.user_role": {
    where: "user_id in (select id from platform.app_user where tenant_id = $1)",
    references: ["platform.app_user"],
  },
  "platform.webhook_delivery": {
    where:
      "subscription_id in (select id from platform.webhook_subscription where tenant_id = $1) " +
      "or event_id in (select id from platform.outbox where tenant_id = $1)",
    references: ["platform.webhook_subscription", "platform.outbox"],
  },
  "platform.tenant": {
    where: "id = $1",
    references: [],
  },
};

export interface DiscoveredTable {
  schema: string;
  name: string;
  hasTenantId: boolean;
}

export interface ForeignKeyEdge {
  childSchema: string;
  childTable: string;
  parentSchema: string;
  parentTable: string;
}

export interface DeletionTablePlan {
  schema: string;
  table: string;
  qualifiedName: string;
  hasTenantId: boolean;
  countSql: string;
  deleteSql: string;
  params: unknown[];
}

function qualifiedName(schema: string, table: string): string {
  return `${schema}.${table}`;
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function quoteQualified(schema: string, table: string): string {
  return `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
}

/**
 * Build an ordered, fail-closed deletion plan from catalog metadata. Children
 * are deleted before their parents (including no-tenant child tables) and
 * `platform.tenant` is always deleted last.
 */
export function buildTenantDeletionPlan(
  tables: DiscoveredTable[],
  foreignKeys: ForeignKeyEdge[],
  tenantId: string,
): DeletionTablePlan[] {
  const entries = new Map<string, DeletionTablePlan>();
  const references = new Map<string, Set<string>>();

  for (const table of tables) {
    const key = qualifiedName(table.schema, table.name);
    if (TENANT_DELETION_RETAINED_TABLES.has(key)) continue;

    let where: string;
    if (table.hasTenantId) {
      where = "tenant_id = $1";
    } else {
      const handler = TENANT_DELETION_NO_TENANT_HANDLERS[key];
      if (!handler) {
        throw new AppError(
          "INTERNAL",
          `tenant deletion plan is missing a handler for no-tenant table ${key}`,
        );
      }
      where = handler.where;
      references.set(key, new Set(handler.references));
    }

    const quoted = quoteQualified(table.schema, table.name);
    entries.set(key, {
      schema: table.schema,
      table: table.name,
      qualifiedName: key,
      hasTenantId: table.hasTenantId,
      countSql: `select count(*)::int as count from ${quoted} where ${where}`,
      deleteSql: `delete from ${quoted} where ${where}`,
      params: [tenantId],
    });
  }

  for (const edge of foreignKeys) {
    const child = qualifiedName(edge.childSchema, edge.childTable);
    const parent = qualifiedName(edge.parentSchema, edge.parentTable);
    if (!entries.has(child) || !entries.has(parent) || child === parent) continue;
    const set = references.get(child) ?? new Set<string>();
    set.add(parent);
    references.set(child, set);
  }

  const nonTenantKeys = [...entries.keys()].filter((key) => key !== TENANT_TABLE).sort();
  const remaining = new Set(nonTenantKeys);
  const indegree = new Map<string, number>();
  const parentsOf = new Map<string, Set<string>>();
  for (const key of nonTenantKeys) {
    const parents = new Set(
      [...(references.get(key) ?? [])].filter(
        (parent) => parent !== TENANT_TABLE && remaining.has(parent),
      ),
    );
    parentsOf.set(key, parents);
    indegree.set(key, 0);
  }
  for (const [child, parents] of parentsOf) {
    for (const parent of parents) {
      if (child === parent) continue;
      indegree.set(parent, (indegree.get(parent) ?? 0) + 1);
    }
  }

  const ordered: DeletionTablePlan[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining].filter((key) => (indegree.get(key) ?? 0) === 0).sort();
    if (ready.length === 0) {
      throw new AppError("INTERNAL", "tenant deletion plan has cyclic foreign keys");
    }
    const key = ready[0]!;
    remaining.delete(key);
    ordered.push(entries.get(key)!);
    for (const parent of parentsOf.get(key) ?? []) {
      indegree.set(parent, (indegree.get(parent) ?? 0) - 1);
    }
  }

  const tenantEntry = entries.get(TENANT_TABLE);
  if (tenantEntry) ordered.push(tenantEntry);
  return ordered;
}

export async function loadTenantDeletionPlan(
  db: Db,
  tenantId: string,
): Promise<DeletionTablePlan[]> {
  const { rows: tableRows } = await db.query<{
    table_schema: string;
    table_name: string;
    has_tenant_id: boolean;
  }>(
    `select t.table_schema, t.table_name,
            exists (
              select 1
                from information_schema.columns c
               where c.table_schema = t.table_schema
                 and c.table_name = t.table_name
                 and c.column_name = 'tenant_id'
            ) as has_tenant_id
       from information_schema.tables t
      where t.table_type = 'BASE TABLE'
        and t.table_schema = any($1::text[])
      order by t.table_schema, t.table_name`,
    [TENANT_DELETION_SCHEMAS],
  );
  const tables: DiscoveredTable[] = tableRows.map((row) => ({
    schema: String(row.table_schema),
    name: String(row.table_name),
    hasTenantId: Boolean(row.has_tenant_id),
  }));

  const { rows: fkRows } = await db.query<{
    child_schema: string;
    child_table: string;
    parent_schema: string;
    parent_table: string;
  }>(
    `select distinct
            tc.table_schema as child_schema,
            tc.table_name as child_table,
            ccu.table_schema as parent_schema,
            ccu.table_name as parent_table
       from information_schema.table_constraints tc
       join information_schema.constraint_column_usage ccu
         on ccu.constraint_name = tc.constraint_name
        and ccu.constraint_schema = tc.constraint_schema
      where tc.constraint_type = 'FOREIGN KEY'
        and tc.table_schema = any($1::text[])
        and ccu.table_schema = any($1::text[])`,
    [TENANT_DELETION_SCHEMAS],
  );
  const foreignKeys: ForeignKeyEdge[] = fkRows.map((row) => ({
    childSchema: String(row.child_schema),
    childTable: String(row.child_table),
    parentSchema: String(row.parent_schema),
    parentTable: String(row.parent_table),
  }));

  return buildTenantDeletionPlan(tables, foreignKeys, tenantId);
}

export interface TenantDeletionTableCount {
  table: string;
  rows: number;
}

export interface TenantDeletionPreview {
  totalRows: number;
  tables: TenantDeletionTableCount[];
}

export async function previewTenantDeletion(
  db: Db,
  tenantId: string,
): Promise<TenantDeletionPreview> {
  const plan = await loadTenantDeletionPlan(db, tenantId);
  const tables: TenantDeletionTableCount[] = [];
  let totalRows = 0;
  for (const entry of plan) {
    const { rows } = await db.query<{ count: number | string }>(entry.countSql, entry.params);
    const count = Number(rows[0]?.count ?? 0);
    totalRows += count;
    tables.push({ table: entry.qualifiedName, rows: count });
  }
  return { totalRows, tables };
}

export async function executeTenantDeletion(
  db: Db,
  tenantId: string,
): Promise<TenantDeletionPreview> {
  const plan = await loadTenantDeletionPlan(db, tenantId);
  const tables: TenantDeletionTableCount[] = [];
  let totalRows = 0;
  for (const entry of plan) {
    const result = await db.query(entry.deleteSql, entry.params);
    const rows = result.rowCount ?? 0;
    totalRows += rows;
    tables.push({ table: entry.qualifiedName, rows });
  }
  return { totalRows, tables };
}
