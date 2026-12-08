# ADR 0002: Contracts, ports and domain events

Status: accepted, 2026-12-09

## Context

Modules must collaborate (orders need stock, shipping needs waybills, delivery triggers billing) without coupling their
implementations.

## Decision

Two collaboration mechanisms only:

1. **Ports** for synchronous calls. The interface lives in `contracts/src/ports.ts`; the implementation lives in the
   owning module and is injected by the composition root.
2. **Domain events** for asynchronous propagation. Event names and zod payloads live in `contracts/src/events.ts`.

Rules:

- Modules may read files of other modules, but never edit them.
- Modules may not import another business module; `@logistics/module-platform` is the only shared platform package.
- Never read another module's tables, not even for reporting. Reports consume events into their own read model.

## Consequences

- The architect becomes the gate for interface changes, which is deliberate.
- Event handlers must be idempotent because the outbox can redeliver.
- A blocking bug in another module becomes an issue, not a drive-by patch.
