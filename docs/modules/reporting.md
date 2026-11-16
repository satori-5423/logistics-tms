# Module: Reporting

Owner: `logistics-architect`

## Purpose

Denormalised facts for operational and revenue reporting, plus the reporting summary API
used by the admin console.

## Data

`reporting.order_fact`, `reporting.revenue_fact`.

No cross-schema foreign keys. Facts are written from events, never by reading module
tables at request time.

## Contracts

Uses `mdm` names for labels. Exposes `GET /api/v1/reporting/summary` with
customer/warehouse/date grouping and `reporting:read`.

## Events

Consumes `order.created`, `order.allocated`, `order.shipped` and `shipment.delivered` to
maintain facts. A backfill command exists (`npm run db:backfill:reporting`).

## HTTP API

- `GET /api/v1/reporting/summary?from=&to=&groupBy=customer|warehouse|day`

## Admin UI

`apps/admin-web` owns the reporting page and export controls; the reporting module is
architect-owned because it crosses business domains.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

KPI dashboard (OTIF/perfect order), operational inbound/outbound/dwell reports,
CSV/Excel/PDF exports, saved views, report permissions, BI/warehouse export.
