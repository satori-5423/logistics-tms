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

Costs and margin:

- `CarrierCost` records the carrier cost of an order/waybill, deriving customer, route and carrier from the freight charge.
- `MarginReport` aggregates revenue, cost, margin and margin rate by customer and route for a period.
- Charges snapshot origin/destination/city and carrier at delivery time so reporting never reads other modules' tables.

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Rate cards, customer pricing vs carrier cost, invoices, statements, reconciliation, margin reports.
