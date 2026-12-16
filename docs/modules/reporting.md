# Module: Reporting

Owner: `logistics-architect`

## Purpose

Denormalised facts for operational and revenue reporting, built-in reports (summary,
operations, KPI), saved custom report definitions and employee/customer exports.

## Data

`reporting.order_fact`, `reporting.revenue_fact`, `reporting.report_definition`.

No cross-schema foreign keys. Facts are written from events, never by reading module
tables at request time.

## Contracts

Uses `mdm` names for labels. Exposes internal routes under `reporting:read` /
`reporting:write` and bound-customer routes under `/api/v1/customer/reports/*`.

## Events

Consumes `order.created`, `order.allocated`, `order.shipped`, `shipment.delivered`,
`tracking.updated` and `charge.created` to maintain facts. A backfill command exists
(`npm run db:backfill:reporting`).

## HTTP API

- Summary: `GET /api/v1/reporting/summary?from=&to=&groupBy=customer|route|day`,
  CSV `GET /api/v1/reporting/summary/export` and PDF `/export.pdf`
- Operations: `GET /api/v1/reporting/operations`, `/operations/export`, `/operations/export.pdf`
- KPI: `GET /api/v1/reporting/kpi`, `/kpi/export.pdf`
- Custom definitions: `GET/POST /api/v1/reporting/definitions`,
  `PATCH/DELETE /api/v1/reporting/definitions/:id`, `POST /definitions/:id/run`
- Customer scoped: `GET /api/v1/customer/reports/summary`, `/operations`, `/kpi`

Dates are inclusive and interpreted in Asia/Shanghai. Revenue is returned in minor units;
rows are split by currency. The full generated route inventory is in
`docs/route-inventory.md`.

## Admin UI

`apps/admin-web` owns the reporting page, export controls and the Custom reports tab; the
reporting module is architect-owned because it crosses business domains.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Deferred external integrations only: BI connectors, data-warehouse export and scheduled
report email delivery.
