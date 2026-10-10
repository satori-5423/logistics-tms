import { randomUUID } from "node:crypto";
import type { DomainEventInput } from "@logistics/contracts";
import type { Db, EventBus } from "@logistics/contracts";

/**
 * Transactional outbox publisher. Events are written in the same transaction
 * as the state change they describe and later dispatched by the worker.
 */
export class OutboxEventBus implements EventBus {
  async publish(db: Db, event: DomainEventInput): Promise<void> {
    await db.query(
      `insert into platform.outbox
         (id, tenant_id, name, version, payload, correlation_id, occurred_at)
       values ($1, $2, $3, $4, $5::jsonb, $6, now())`,
      [
        randomUUID(),
        event.tenantId,
        event.name,
        event.version ?? 1,
        JSON.stringify(event.payload),
        event.correlationId ?? null,
      ],
    );
  }
}
