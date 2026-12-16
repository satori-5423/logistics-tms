# Module: Billing

Owner: `logistics-agent-billing`

## Purpose

Freight pricing, charges, carrier cost, statements, invoices, credit notes and financial
reporting.

## Data

- Pricing: `billing.rate_card`, `billing.rate_rule`, `billing.surcharge_rule`
- Charges: `billing.charge`, `billing.carrier_cost`
- Statements/invoices: `billing.statement`, `billing.invoice`, `billing.credit_note`
- Planning: `billing.budget`, `billing.tax_rate`, `billing.cost_allocation_rule`
- Receivables: `billing.dispute`, `billing.dunning_policy`

No cross-schema foreign keys.

## Contracts

Provides `BillingPort`: create freight charges. Consumes mdm/orders/transport/tracking
ports for pricing context.

## Events

Consumes `shipment.delivered` to create freight and surcharge charges.

## HTTP API

- Charges: `GET /api/v1/charges`, `POST /charges/quote`, `POST /charges/preview`,
  `GET/POST /api/v1/carrier-costs`, `GET /api/v1/margins`
- Rate cards: `/api/v1/rate-cards`, versions/approval/activation, rules, rate rules
- Statements/invoices: `/api/v1/statements`, `/lock`, `/export`, `/api/v1/invoices`,
  `/export`, `/credit-notes`
- Surcharges: `/api/v1/billing/surcharge-rules`
- Planning: `/api/v1/billing/budgets`, `/budget-vs-actual`, `/tax-rates`, `/tax/preview`,
  `/cost-allocation-rules`, `/cost-allocation/preview`
- Receivables: `/api/v1/billing/disputes`, `/dunning-policies`, `/dunning/due`,
  `/aging`, `/carrier-reconciliation`
- Scheduled statements: `/api/v1/billing/statement-schedules`, `/generate-due`

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Payment-gateway integration and e-invoice integration are deferred external items; internal
remainder: invoice PDF rendering, tax fields on invoices, dunning delivery, dispute evidence
attachments, multi-currency/FX.
