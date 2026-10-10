# ADR 0004: Single database, tenant column on every aggregate

Status: accepted, 2026-12-09

## Context

The system serves one logistics operator today, but a tenant model is expensive to retrofit and cheap to carry from the
start. A customer portal also needs strict row scoping.

## Decision

- One database, one schema per module, `tenant_id uuid not null` on every aggregate.
- `tenants` live in `platform.tenant`. The demo deployment has a single tenant.
- Every port and event carries `tenantId` explicitly; nothing is inferred from ambient state inside modules.
- Customer portal access is scoped by `platform.app_user.customer_id`, not by tenant. A customer sees only its own
  orders. Self-registered accounts stay `pending` until staff bind them to a customer record.

## Consequences

- Slightly larger indexes and every query needs a tenant predicate.
- Cross-tenant operations require an explicit, auditable path.
- Later SaaS use needs only onboarding: create tenants, move tenant-scoped rows, keep the same code.
