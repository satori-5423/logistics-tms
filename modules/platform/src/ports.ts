import { randomUUID } from "node:crypto";
import type { AuditPort, Db, ReferencePort } from "@logistics/contracts";

export class SequenceService implements ReferencePort {
  constructor(private readonly db: Db) {}

  async next(tenantId: string, name: string): Promise<number> {
    const { rows } = await this.db.query(
      `insert into platform.sequence (tenant_id, name, value)
       values ($1, $2, 1)
       on conflict (tenant_id, name)
       do update set value = platform.sequence.value + 1
       returning value`,
      [tenantId, name],
    );
    return Number(rows[0]?.["value"] ?? 0);
  }
}

export class AuditService implements AuditPort {
  constructor(private readonly db: Db) {}

  async record(input: {
    tenantId: string;
    actorUserId?: string;
    action: string;
    entity: string;
    entityId?: string;
    data?: unknown;
  }): Promise<void> {
    await this.db.query(
      `insert into platform.audit_log
         (id, tenant_id, actor_user_id, action, entity, entity_id, data)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        randomUUID(),
        input.tenantId,
        input.actorUserId ?? null,
        input.action,
        input.entity,
        input.entityId ?? null,
        input.data === undefined ? null : JSON.stringify(input.data),
      ],
    );
  }
}
