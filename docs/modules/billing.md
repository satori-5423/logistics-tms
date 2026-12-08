# Module: Billing

Owner: `logistics-agent-billing`

## Purpose

Freight charges. The current rule is a flat fee per delivered shipment; rate cards and invoices come next.

## Data

billing.charge

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `BillingPort`: create charge, list charges.

## Events

Consumes shipment.delivered to create a charge.

## HTTP API

GET /charges - staff with `billing:read` see the whole tenant; a bound customer account sees only its own charges.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Rate cards, customer pricing vs carrier cost, invoices, statements, reconciliation, margin reports.
