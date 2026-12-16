# Billing module

Freight charges for delivered shipments. Owns schema `billing`, consumes
`shipment.delivered`, and implements `BillingPort`.

## Tables

| Table | Purpose |
| --- | --- |
| `billing.charge` | One freight charge per delivered order, with the pricing snapshot |
| `billing.rate_card` | Named price list, either customer-specific or tenant-default, with version/status |
| `billing.rate_rule` | A price line inside a rate card |
| `billing.statement` | One period statement per customer and currency |
| `billing.statement_line` | Charge snapshots included in a statement |
| `billing.statement_schedule` | Weekly/monthly cadence and next run date for draft statements |
| `billing.invoice` | Invoice issued from a locked statement |
| `billing.carrier_cost` | Carrier invoice lines attributed to a billed shipment |
| `billing.carrier_cost_settlement` | Approval/payment status for each carrier cost |
| `billing.driver_expense` | Driver-submitted waybill expense with review status |
| `billing.credit_note` | Red invoice / credit note against an issued invoice |
| `billing.surcharge_rule` | Customer/route/date surcharge, fixed or percent/index based |
| `billing.index_rate` | Named monthly percentage used by index surcharges |
| `billing.budget` | Period/currency budget used by the budget-vs-actual report |
| `billing.dispute` | Customer dispute against an invoice and optional charge line |
| `billing.cost_allocation_rule` | Named basis (weight/volume/pieces) used to split shared costs |
| `billing.dunning_policy` | Overdue-age threshold and suggested collection action |
| `billing.tax_rate` | Tenant tax rate with country/region scope and effective window |
| `billing.fx_rate` | Daily directional FX rate per tenant and currency pair |
| `billing.margin_daily` | Daily revenue/cost read model by customer and route |

`rate_card.customer_id = null` makes the card the tenant default. A card may
also have an effective-date window (`effective_from` / `effective_to`, both
inclusive). Rules belong to exactly one card and define a route filter, a
basis, a unit price and a minimum charge. All money is stored in minor units.

## Pricing

`src/pricing.ts` is a pure engine. It receives a snapshot of the rate cards and
the shipment metrics, and returns a quote with full rule traceability, or null
when nothing matches.

Supported bases:

| Basis | Billable quantity |
| --- | --- |
| `WEIGHT` | `weightKg` |
| `VOLUME` | `volumeM3` |
| `PIECE` | `pieces`, truncated to whole units |
| `FLAT` | `1` |

The final amount is `max(round(unitPrice * quantity), minimumCharge)`. A rule
matches when its card is active, the card applies to the customer or is the
tenant default, the effective window contains the billing date, and each
non-null route field (case-insensitive) equals the shipment city.

When more than one rule matches, precedence is:

1. customer-specific card before tenant-default card,
2. more matched route dimensions before fewer,
3. higher rule priority,
4. stable card/rule id ordering for determinism.

## Delivery flow

On `shipment.delivered` billing:

1. reads billable metrics from `OrdersPort.getShipmentMetrics` (the orders
   module owns order lines and item weights),
2. reads the origin/destination cities from `TransportPort.getByWaybillNo`,
3. quotes the rate-card engine using the delivery date,
4. writes the charge with the winning card/rule and the billable snapshot.

If the order metrics cannot be resolved, or no rule matches, billing falls back
to the flat demo fee with a null pricing snapshot. Event replays are safe
because `(tenant_id, order_id, charge_key)` is unique and the insert uses
`on conflict do nothing`.

## Charge traceability

Every charge stores the winning `rate_card_id`, `rate_rule_id`, `basis`,
`billable_quantity`, `unit_price`, `minimum_applied` and `charge_key`. These are
historical snapshots and intentionally have no foreign key, so changing or
retiring a rate card never rewrites how a delivered shipment was billed.

## Statements and invoices

A statement aggregates one customer's charges for a period and currency. The
period is inclusive; generation copies the matching charges into
`billing.statement_line`, so later charge edits never rewrite the document.
Charges already included in a locked statement are excluded from new drafts.

- `POST /api/v1/statements` creates or refreshes a `DRAFT`.
- Regenerating a `DRAFT` replaces its lines and totals; a `LOCKED` statement
  returns `CONFLICT`.
- Charges created before customer scoping may have a null customer. Generation
  resolves them from the waybill through `TransportPort`, falling back to
  `OrdersPort.getOrderCustomer` when the charge has no waybill; it snapshots the
  route/carrier and adds their revenue to the margin model. Backfilled charges
  also re-emit `charge.created` so reporting can replay revenue. If any charge
  in the period still has no customer, generation fails with `UNPROCESSABLE`
  instead of silently omitting it.
- `POST /api/v1/statements/:id/lock` freezes the lines and rejects any charge
  that is already locked in another statement.
- `POST /api/v1/invoices` requires a locked statement. It issues one immutable
  invoice per statement (`INV-<year>-<sequence>`) and is idempotent on retry.
- Issuing an invoice snapshots tax from the tenant's active global tax rate
  effective on the statement `periodEnd`: inclusive rates keep the gross total
  and store `total - net` as tax; exclusive rates add tax to the total. With no
  applicable global rate, tax is zero. The rate id and name are snapshotted, so
  later rate edits never rewrite issued invoices.
- Each statement has a billing-local business number
  (`ST-<year>-<sequence>`); an invoice snapshots the statement number it was
  issued from.
- Statement and invoice CSV exports use those business numbers, the customer
  name, waybill and readable status, and localize headers/status from the
  request `Accept-Language` (en, zh-CN, ja). Internal UUIDs are not exported.
- CSV amounts use ISO 4217 minor units (for example JPY has 0 decimals and KWD
  has 3). Cells beginning with `=`, `+`, `-` or `@` are prefixed with an
  apostrophe so spreadsheet applications treat them as text, not formulas.

## Invoice PDF

`GET /api/v1/invoices/:id/pdf` streams an A4 PDF for an issued invoice using
the same visibility rules as invoice detail: staff need `billing:read`, and a
customer account may only download its own invoices. Unknown invoices, other
tenants and other customers return `404`.

The PDF includes the invoice and statement numbers, customer name, period,
status, issue time, tax amount and rate name, statement lines (waybill,
description, amount) and the invoice total. Long line lists paginate with a
repeated table header. The response uses `Content-Type: application/pdf` and
`Content-Disposition: attachment; filename="<invoiceNo>.pdf"`.

Rendering uses the standard Helvetica font, which only covers Latin-1. Any
non-Latin-1 character (for example Chinese or Japanese) is replaced with `?` in
the PDF. CSV exports remain fully Unicode.

## Statement schedules

Schedules describe when draft statements should be generated. A schedule has a
`customerId` (null means all customers), a `cadence` (`WEEKLY` or `MONTHLY`),
and the next run date. Customer and cadence are unique per tenant, including the
all-customers scope.

- `GET /api/v1/billing/statement-schedules` lists schedules.
- `POST /api/v1/billing/statement-schedules` creates `{ customerId?, cadence,
  nextRunOn, active? }`; an unknown customer returns `404` and a duplicate scope
  returns `409`.
- `PATCH /api/v1/billing/statement-schedules/:id` edits any field.
- `PATCH /api/v1/billing/statement-schedules/:id/archive` deactivates one.

`POST /api/v1/billing/statement-schedules/generate-due?asOf=YYYY-MM-DD` is meant
for an external scheduler; no worker or timer is included. For every active
schedule with `nextRunOn <= asOf` it generates `DRAFT` statements using the
existing statement logic, then advances the schedule by one cadence. One period
is processed per schedule per call, so repeated calls catch up on missed runs.
`asOf` defaults to the current date.

The run on `nextRunOn` covers the block immediately before it: the previous 7
days for `WEEKLY`, or the previous calendar month for `MONTHLY`. Drafts are
created per customer and currency; customers with no unlocked charges in the
period are skipped with reason `no charges for period` and the schedule still
advances. The response reports `generated`, `skipped`, and per-schedule windows,
new run dates and skip reasons. Locked statements are reported as skips instead
of aborting the whole run. Nothing is sent and no invoice is issued.

## Charge preview

`POST /api/v1/charges/preview` runs the pricing engine without writing a charge,
margin row or outbox event. The body is either `{ "orderId": "..." }` or a
`CreateOrderInput` draft.

- An existing order is resolved through `OrdersPort` for the customer and
  billable metrics; the route/carrier is taken from the shipment waybill through
  `TransportPort`/`OutboundPort`.
- A draft order resolves customer/warehouse/items through `MdmPort` and computes
  weight/volume/pieces from the lines.
- The response is a `FreightQuote`; when no rate rule matches it returns the
  flat fallback with null card/rule ids and basis `FLAT`.
- The endpoint requires `billing:write` but is read-only.

`POST /api/v1/customer/orders/preview` is the customer-facing variant. It
requires an authenticated customer account and takes the same draft body without
`customerId`. The logged-in customer is always used, even if the body contains
another id. It calls the same `ChargePreviewService.previewDraft`, returns a
`FreightQuote`, and never writes charges, margin or events. Accounts without a
bound customer receive `403`; unknown warehouses or items return `404`; no
matching rate falls back to the flat fee.

`POST /api/v1/customer/quotes/pdf` takes the same draft body and calls
`previewDraft` for the logged-in customer, then returns an A4 PDF attachment.
The PDF shows the customer name, generation time, a seven-day validity date,
the quoted amount and currency, basis, billable quantity and the minimum-charge
flag. It is a non-binding estimate; the endpoint writes nothing to the database.

## Carrier reconciliation

`GET /api/v1/billing/carrier-reconciliation?from=&to=&carrierId=` is a
read-only view of customer freight (`billing.charge`) versus carrier costs
(`billing.carrier_cost`), grouped by waybill and currency. Rows with only one
side are kept and flagged with `hasRevenue` / `hasCost`; `difference` is
revenue minus cost. The response also returns per-currency totals. Date filters
apply to the charge date and cost incurred date; `carrierId` matches either
side. No documents are modified.

## Budgets

Budgets are unique per tenant, period and currency, and store integer minor
units. CRUD is available under `/api/v1/billing/budgets` (`billing:read/write`).

`GET /api/v1/billing/budget-vs-actual?from=&to=` returns one row per currency:

- `budget`: budgets fully inside the requested range (all budgets when omitted);
- `revenue`: freight charges in the range;
- `cost`: carrier costs in the range;
- `difference`: budget minus carrier cost;
- `utilization`: cost divided by budget, null when there is no budget.

Currencies that only have actuals (no budget) are included with budget 0.
Actuals use the charge date and carrier-cost incurred date, matching other
billing reports. No documents are modified.

## Disputes

Customers can dispute an issued invoice, optionally pointing at one charge
line. Disputes are tenant-scoped: the invoice and charge must belong to the
current tenant or the request returns `NOT_FOUND`.

Status flow:

```
OPEN -> UNDER_REVIEW -> ACCEPTED
                     -> REJECTED
```

Creation starts at `OPEN`. Invalid transitions (for example `OPEN` straight to
`ACCEPTED`, or reopening a closed dispute) return `CONFLICT`. A resolution note
can be set or changed without a status change.

- `GET /api/v1/billing/disputes?status=&invoiceId=` lists disputes, newest first.
- `POST /api/v1/billing/disputes` creates one from `{ invoiceId, chargeId?, reason }`.
- `PATCH /api/v1/billing/disputes/:id` applies `{ status?, resolutionNote? }`.

All endpoints require billing permissions and write `dispute.create` /
`dispute.update` audit entries. No invoice or charge document is modified.

## Cost allocation

Cost allocation rules name a basis (`WEIGHT`, `VOLUME` or `PIECE`) for splitting
a shared cost across shipment lines. Rule names are unique per tenant;
archiving keeps the rule row and only clears `active`.

- `GET /api/v1/billing/cost-allocation-rules` lists rules, newest first.
- `POST /api/v1/billing/cost-allocation-rules` creates one from `{ name, basis }`.
- `PATCH /api/v1/billing/cost-allocation-rules/:id/archive` deactivates one.

`POST /api/v1/billing/cost-allocation/preview` is a pure calculation and writes
no documents. It takes `{ ruleId, totalAmount, currency, rows }` where each row
is `{ id, weightKg, volumeM3, pieces }`. The active rule selects the metric;
each row gets `floor(totalAmount * metric / totalMetric)` and the remaining
units go to the largest fractional remainders (input order breaks ties), so the
row amounts always sum to `totalAmount`. The response echoes the rule, basis,
currency, total weight and the number of remainder units distributed.

A missing or archived rule, or rows whose selected metric sums to zero, returns
`422`. Negative values and duplicate row ids are rejected with `400`.

## Rate card versions

A new card is created as version 1 and `ACTIVE`. Existing cards were backfilled as
`ACTIVE` version 1. Version copies keep the same customer/date fields and rules,
start as `DRAFT`, and do not affect the original card, its rules or historical
charges.

Status flow:

```
DRAFT -> PENDING_APPROVAL -> APPROVED -> ACTIVE
ARCHIVED (previous active card in the same customer scope)
```

- `POST /api/v1/rate-cards/:id/versions` copies a card/rules into the next DRAFT.
- `POST /api/v1/rate-cards/:id/submit` requires DRAFT.
- `POST /api/v1/rate-cards/:id/approve` requires PENDING_APPROVAL.
- `POST /api/v1/rate-cards/:id/activate` requires APPROVED and archives the
  previously active card(s) with the same `customer_id` (including null).
- Invalid transitions return `CONFLICT`; activation/approval writes audit.

Only `ACTIVE` cards are used by quoting and delivery pricing.

## Surcharges

Surcharge rules add independent charge lines on top of the base freight. A rule
may target a customer (or all customers), origin/destination cities (or any),
and an inclusive validity window. Every active matching rule applies; there is
no precedence between surcharges.

`kind` selects the calculation:

- `FIXED` requires `amount` in a currency and keeps the historical behaviour.
- `PERCENT` requires either `percentBp` (1..10000) or an `indexName`, but not
  both. The amount is `round(base freight amount * percentBp / 10000)` in the
  base freight currency.

When `indexName` is set, the latest `billing.index_rate` row with that name and
`period <= delivery date` supplies the percentage. If no period exists, the
rule is skipped and other surcharges continue. Index rates are managed with
`GET/POST /api/v1/billing/index-rates` (`{ name, period, percentBp }`); name and
period are unique per tenant.

On `shipment.delivered` each matching rule writes one `billing.charge` with
`charge_key = SURCHARGE:<ruleId>` and a description containing the rule note.
Event replay remains idempotent because the charge key is stable. Surcharges
publish `charge.created` and update the margin model exactly like base freight.

`GET/POST /api/v1/billing/surcharge-rules` manage rules and
`PATCH /api/v1/billing/surcharge-rules/:id/archive` deactivates one. Validation
rejects mixed kinds (`FIXED` with `percentBp`/`indexName`, `PERCENT` with
`amount`), missing percentages and out-of-range basis points.

## Driver expenses

Drivers can submit expenses for a waybill assigned to them. The driver routes
require `driver:read` / `driver:write` and call
`TransportPort.getDriverUserId`; an unknown, unassigned or other-driver waybill
returns the same `404`.

- `POST /api/v1/driver/waybills/:waybillNo/expenses` accepts `{ category,
  amount, currency, incurredOn, note? }`. Categories are `TOLL`, `FUEL`,
  `PARKING` and `OTHER`; `amount` is a positive integer in minor units;
  `currency` is a 3-letter code normalized to uppercase (default `CNY`);
  `incurredOn` must be a real date; `note` is at most 500 characters. The
  expense starts `SUBMITTED` and records the authenticated driver.
- `GET /api/v1/driver/waybills/:waybillNo/expenses` lists that tenant/waybill's
  expenses newest first.

Billing staff use `billing:read` to list
`GET /api/v1/billing/driver-expenses?status=&waybillNo=` (limit 200) and
`billing:write` to approve or reject one:

- `POST /api/v1/billing/driver-expenses/:id/approve`
- `POST /api/v1/billing/driver-expenses/:id/reject`

Both accept an optional `{ note? }`. Only `SUBMITTED` expenses can be reviewed;
other states return `409`. Review records `reviewedBy`, `reviewNote` and
`reviewedAt`, and writes `driver_expense.approve` / `driver_expense.reject`
audit entries. Submissions write `driver_expense.submit`. Requests are
tenant-scoped; the customer UI is a later stage.

## Credit notes

`POST /api/v1/invoices/:id/credit-notes` issues a red invoice for a partial or
full credit. Notes are numbered `CN-<year>-<sequence>` per tenant, use the
invoice currency, and require a reason. The cumulative amount of all credit
notes may not exceed the invoice total; the original invoice is never mutated.
Only issued invoices can be credited.

`GET /api/v1/invoices/:id/credit-notes` lists the notes for an invoice. Both
endpoints are staff-only: `billing:write` / `billing:read`.

## Aging

`GET /api/v1/billing/aging?asOf=YYYY-MM-DD` returns unpaid receivables grouped by
customer and currency. Until a payment ledger exists, every issued invoice and
every locked statement without an invoice is treated as fully unpaid.

Buckets are measured from `issuedAt` (or `lockedAt` for statements without an
invoice) up to `asOf`, inclusive:

| Bucket | Days since issuance |
| --- | --- |
| `days0To30` | 0-30 |
| `days31To60` | 31-60 |
| `days61To90` | 61-90 |
| `daysOver90` | more than 90 |

The response also reports `netDays: 30` and amounts in minor currency units.
Future-dated documents are excluded; `asOf` defaults to the current date.

## Customer outstanding

`GET /api/v1/billing/customers/:customerId/outstanding` returns issued invoice
totals grouped by currency as `{ items: [{ currency, amount }] }`, using minor
units. Until a payment ledger exists, every `ISSUED` invoice is treated as
outstanding; there is no netting against credit notes. The route requires
`billing:read` and is tenant-scoped.

The same aggregate is exposed as the optional
`BillingPort.customerOutstanding(tenantId, customerId)` port so order credit
checks can read it without calling HTTP.

`BillingPort.hasCustomerReferences(tenantId, customerId)` reports whether any
billing table with a `customer_id` column references the customer: `charge`,
`rate_card`, `statement`, `invoice`, `carrier_cost`, `margin_daily`,
`credit_note`, `surcharge_rule` or `statement_schedule`. It is tenant-scoped and
used as a pre-merge safety check.

## FX rates

`billing.fx_rate` stores directional daily rates (`base_currency`, `quote_currency`,
`rate numeric(18,8)`, `effective_date`) unique per tenant and date.

- `GET /api/v1/billing/fx-rates?base=&quote=&from=&to=` requires `billing:read`
  and returns `{ items }` ordered by `effectiveDate` descending, then base and
  quote. `rate` is returned as decimal text preserving 8 fractional digits.
- `PUT /api/v1/billing/fx-rates` requires `billing:write` and upserts by
  `(baseCurrency, quoteCurrency, effectiveDate)`. Currency codes are 3 letters
  and normalized to uppercase, base and quote must differ, rate must be finite,
  positive, fit `numeric(18,8)` and have at most 8 decimal places, and the date
  must be a real `YYYY-MM-DD`. Each upsert writes an `fx_rate.upsert` audit entry
  with currencies, date and rate.
- `GET /api/v1/billing/fx-rates/convert?from=&to=&amount=&asOf=` requires
  `billing:read`. `amount` is a safe integer in minor units. Same-currency
  conversions return the original amount with rate `1`; otherwise the latest
  rate with `effective_date <= asOf` is used and `converted = Math.round(amount
  * rate)`. Missing rates return `404`. `asOf` defaults to today UTC.

Document/report conversion uses a stricter contract:

- `GET /api/v1/statements/:id?baseCurrency=...` and
  `GET /api/v1/invoices/:id?baseCurrency=...` keep the existing fields and
  original `currency`/`totalAmount` unchanged. Passing `baseCurrency` adds
  `baseConversion: { baseCurrency, amount, rate, effectiveDate, asOf }`, where
  `amount` is the converted minor-unit total. Statements use `periodEnd` as
  `asOf`; invoices use the UTC date of `issuedAt`. Same-currency conversion is
  identity (`rate: 1`, `effectiveDate = asOf`).
- `GET /api/v1/margins?...&baseCurrency=...` leaves the response unchanged when
  `baseCurrency` is omitted. When present it adds `baseCurrency` and
  `baseTotals: { revenue, cost, margin, marginRate }` as `Money` values in the
  base currency, plus `baseRevenue`/`baseCost`/`baseMargin` on each row. Every
  `billing.margin_daily` row is converted using its own `period_date` as `asOf`
  and then aggregated; the existing `currency` filter and ordering still apply.
- Any missing cross-currency pair/date in these endpoints fails with `422`
  (`UNPROCESSABLE`) and a message naming `FROM->TO` and the date. No implicit
  inverse-rate derivation or fallback to another pair is performed. All
  conversions are tenant-scoped and round to minor units with `Math.round`.

## Tax rates

Tax rates are tenant-scoped, named uniquely, and hold a rate in basis points
(`rateBp`, 1300 = 13%, range 0..10000) plus an inclusive flag and an effective
window. Country and region are optional and stored uppercase; null means global.

- `GET /api/v1/billing/tax-rates` lists rates.
- `POST /api/v1/billing/tax-rates` creates `{ name, country?, region?, rateBp,
  inclusive, effectiveFrom, effectiveTo? }`; duplicate names return `409`.
- `PATCH /api/v1/billing/tax-rates/:id` edits any field plus `active`.
- `PATCH /api/v1/billing/tax-rates/:id/archive` deactivates one.

`POST /api/v1/billing/tax/preview` is a pure calculation and does not touch
invoices. It takes `{ amount, currency, taxRateId?, country?, region?, asOf? }`
and returns `{ taxRateId, currency, rateBp, inclusive, amount, taxAmount,
netAmount, grossAmount }`. Amounts are integer minor units.

Selection: an explicit `taxRateId` wins. Otherwise only active rates whose
effective window contains `asOf` are considered, a rate region/country must
match the selector (null is a global fallback), and the most specific match
wins (country+region, then country, then global). Newer effective dates, then
newer records, break ties. No match returns `422`.

Calculation uses `rateBp` and half-up commercial rounding to a whole minor
unit. For an exclusive amount (`amount` is net) `taxAmount = round(amount *
rateBp / 10000)`. For an inclusive amount (`amount` is gross) `netAmount =
round(amount * 10000 / (10000 + rateBp))` and `taxAmount = amount - netAmount`,
so `netAmount + taxAmount == grossAmount` exactly.

Invoice issuance only uses active global rates (`country` and `region` null)
effective on the statement `periodEnd`; if several match, the latest
`effectiveFrom` wins. The applied `taxAmount`, `taxRateId` and `taxRateName` are
snapshotted on the invoice. Country/region rates remain preview-only for now.

## Dunning

Dunning policies map an overdue age to a suggested collection action
(`NOTE`, `EMAIL` or `CALL`). Names are unique per tenant and
`daysOverdue` is a non-negative integer. Archiving keeps the row and only
clears `active`.

- `GET /api/v1/billing/dunning-policies` lists policies by `daysOverdue`.
- `POST /api/v1/billing/dunning-policies` creates `{ name, daysOverdue, action }`.
- `PATCH /api/v1/billing/dunning-policies/:id` edits any of those fields plus
  `active`.
- `PATCH /api/v1/billing/dunning-policies/:id/archive` deactivates a policy.

`GET /api/v1/billing/dunning/due?asOf=YYYY-MM-DD` returns overdue unpaid
invoices without changing them or sending anything. Until a payment ledger
exists every issued invoice is treated as unpaid, and `overdueDays` is counted
from issuance. Each row includes the largest active policy whose `daysOverdue`
threshold is reached, plus `suggestedAction`; invoices before any threshold
(or with no active policy) are still listed with `policy: null` and
`suggestedAction: null`. Future-dated and same-day invoices are excluded, and
`asOf` defaults to the current date.

## Carrier costs and margin

The delivery handler also snapshots `origin_city`, `destination_city`,
`carrier_id` and `carrier_name` from `TransportPort`, so margin reporting never
reads transport tables.

Carrier costs are entered against a billed shipment by `orderId` or
`waybillNo`. Billing resolves the customer, route and carrier from the charge
snapshot and rejects costs without a matching charge or with a different
currency. Multiple cost lines per shipment are allowed.

Each carrier cost starts `PENDING` in `billing.carrier_cost_settlement`.
`GET /api/v1/carrier-costs/settlements?status=&carrierId=&from=&to=&limit=`
returns the cost fields plus settlement status, newest `incurredOn` first.
`PATCH /api/v1/carrier-costs/:id/settlement` moves the status:

```
PENDING  -> APPROVED | DISPUTED
DISPUTED -> APPROVED
APPROVED -> PAID | DISPUTED
PAID     -> (terminal)
```

Approval records `approvedAt`/`approvedBy`; paying records `paidAt` and an
optional `paymentReference`; moving to `DISPUTED` clears approval/payment
fields. Other transitions return `409`, and unknown or other-tenant costs
return `404`. Every transition writes a `carrier_cost.settlement.update`
audit entry.

`billing.margin_daily` is the reporting read model. Normal writes update it in
the same transaction:

- a new charge adds revenue and one charge count,
- a carrier cost adds cost,

so event replays and statement generation never double count. The rebuild
method recreates the model from `billing.charge` and `billing.carrier_cost`
for backfills.

`GET /api/v1/margins` groups by customer and route for a period and currency,
returning revenue, cost, margin and `marginRate = margin / revenue` (null when
revenue is zero).

## HTTP API

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/charges` | `billing:read`, or a bound customer | List charges |
| POST | `/api/v1/charges/quote` | `billing:read` | Quote shipment metrics without an order |
| POST | `/api/v1/charges/preview` | `billing:write` | Dry-run quote by order id or draft order input |
| POST | `/api/v1/customer/orders/preview` | bound customer account | Customer draft order price preview |
| POST | `/api/v1/customer/quotes/pdf` | bound customer account | Customer freight quote PDF |
| GET | `/api/v1/billing/aging` | `billing:read` | Unpaid receivables by customer, currency and age bucket |
| GET | `/api/v1/billing/customers/:customerId/outstanding` | `billing:read` | Issued invoice totals by currency for one customer |
| GET | `/api/v1/billing/fx-rates` | `billing:read` | List daily FX rates |
| PUT | `/api/v1/billing/fx-rates` | `billing:write` | Upsert a daily FX rate |
| GET | `/api/v1/billing/fx-rates/convert` | `billing:read` | Convert an amount using the latest FX rate |
| GET | `/api/v1/billing/carrier-reconciliation` | `billing:read` | Freight vs carrier cost by waybill |
| GET | `/api/v1/billing/budgets` | `billing:read` | List budgets |
| POST | `/api/v1/billing/budgets` | `billing:write` | Create a budget |
| PATCH | `/api/v1/billing/budgets/:id` | `billing:write` | Update a budget |
| DELETE | `/api/v1/billing/budgets/:id` | `billing:write` | Delete a budget |
| GET | `/api/v1/billing/budget-vs-actual` | `billing:read` | Budget vs actual by currency |
| GET | `/api/v1/billing/disputes` | `billing:read` | List disputes |
| POST | `/api/v1/billing/disputes` | `billing:write` | Create a dispute |
| PATCH | `/api/v1/billing/disputes/:id` | `billing:write` | Advance status or add a resolution note |
| GET | `/api/v1/billing/cost-allocation-rules` | `billing:read` | List cost allocation rules |
| POST | `/api/v1/billing/cost-allocation-rules` | `billing:write` | Create a cost allocation rule |
| PATCH | `/api/v1/billing/cost-allocation-rules/:id/archive` | `billing:write` | Deactivate a cost allocation rule |
| POST | `/api/v1/billing/cost-allocation/preview` | `billing:read` | Preview a cost allocation |
| GET | `/api/v1/billing/dunning-policies` | `billing:read` | List dunning policies |
| POST | `/api/v1/billing/dunning-policies` | `billing:write` | Create a dunning policy |
| PATCH | `/api/v1/billing/dunning-policies/:id` | `billing:write` | Update a dunning policy |
| PATCH | `/api/v1/billing/dunning-policies/:id/archive` | `billing:write` | Deactivate a dunning policy |
| GET | `/api/v1/billing/dunning/due` | `billing:read` | Overdue invoices and suggested actions |
| GET | `/api/v1/billing/tax-rates` | `billing:read` | List tax rates |
| POST | `/api/v1/billing/tax-rates` | `billing:write` | Create a tax rate |
| PATCH | `/api/v1/billing/tax-rates/:id` | `billing:write` | Update a tax rate |
| PATCH | `/api/v1/billing/tax-rates/:id/archive` | `billing:write` | Deactivate a tax rate |
| POST | `/api/v1/billing/tax/preview` | `billing:read` | Preview tax for an amount |
| GET | `/api/v1/billing/surcharge-rules` | `billing:read` | List surcharge rules |
| POST | `/api/v1/billing/surcharge-rules` | `billing:write` | Create a surcharge rule |
| PATCH | `/api/v1/billing/surcharge-rules/:id/archive` | `billing:write` | Deactivate a surcharge rule |
| GET | `/api/v1/billing/index-rates` | `billing:read` | List index rates |
| POST | `/api/v1/billing/index-rates` | `billing:write` | Create an index rate |
| GET | `/api/v1/rate-cards` | `billing:read` | List rate cards |
| POST | `/api/v1/rate-cards` | `billing:write` | Create a rate card |
| PATCH | `/api/v1/rate-cards/:id` | `billing:write` | Update or deactivate a card |
| GET | `/api/v1/rate-cards/:id/rules` | `billing:read` | List a card's rules |
| POST | `/api/v1/rate-cards/:id/versions` | `billing:write` | Copy a card into the next DRAFT version |
| POST | `/api/v1/rate-cards/:id/submit` | `billing:write` | Submit a DRAFT for approval |
| POST | `/api/v1/rate-cards/:id/approve` | `billing:write` | Approve a pending card |
| POST | `/api/v1/rate-cards/:id/activate` | `billing:write` | Activate an approved card |
| POST | `/api/v1/rate-rules` | `billing:write` | Create a rule |
| PATCH | `/api/v1/rate-rules/:id` | `billing:write` | Update or deactivate a rule |
| GET | `/api/v1/statements` | `billing:read`, or a bound customer | List statements |
| POST | `/api/v1/statements` | `billing:write` | Generate or refresh a draft statement |
| GET | `/api/v1/statements/:id` | `billing:read`, or the owning customer | Statement detail with lines |
| POST | `/api/v1/statements/:id/lock` | `billing:write` | Lock a statement |
| GET | `/api/v1/statements/:id/export` | `billing:read`, or the owning customer | Statement CSV |
| GET | `/api/v1/billing/statement-schedules` | `billing:read` | List statement schedules |
| POST | `/api/v1/billing/statement-schedules` | `billing:write` | Create a statement schedule |
| PATCH | `/api/v1/billing/statement-schedules/:id` | `billing:write` | Update a statement schedule |
| PATCH | `/api/v1/billing/statement-schedules/:id/archive` | `billing:write` | Deactivate a statement schedule |
| POST | `/api/v1/billing/statement-schedules/generate-due` | `billing:write` | Generate drafts for due schedules |
| POST | `/api/v1/invoices` | `billing:write` | Issue an invoice from a locked statement |
| GET | `/api/v1/invoices` | `billing:read`, or a bound customer | List invoices |
| GET | `/api/v1/invoices/:id` | `billing:read`, or the owning customer | Invoice detail with lines |
| GET | `/api/v1/invoices/:id/export` | `billing:read`, or the owning customer | Invoice CSV |
| GET | `/api/v1/invoices/:id/pdf` | `billing:read`, or the owning customer | Invoice PDF |
| POST | `/api/v1/invoices/:id/credit-notes` | `billing:write` | Issue a credit note |
| GET | `/api/v1/invoices/:id/credit-notes` | `billing:read` | List credit notes |
| POST | `/api/v1/carrier-costs` | `billing:write` | Record a carrier cost line |
| GET | `/api/v1/carrier-costs` | `billing:read` | List carrier costs |
| GET | `/api/v1/carrier-costs/settlements` | `billing:read` | List carrier costs with settlement status |
| PATCH | `/api/v1/carrier-costs/:id/settlement` | `billing:write` | Update settlement status |
| POST | `/api/v1/driver/waybills/:waybillNo/expenses` | `driver:write` | Submit a driver expense for an assigned waybill |
| GET | `/api/v1/driver/waybills/:waybillNo/expenses` | `driver:read` | List expenses for an assigned waybill |
| GET | `/api/v1/billing/driver-expenses` | `billing:read` | List driver expenses for review |
| POST | `/api/v1/billing/driver-expenses/:id/approve` | `billing:write` | Approve a submitted expense |
| POST | `/api/v1/billing/driver-expenses/:id/reject` | `billing:write` | Reject a submitted expense |
| GET | `/api/v1/margins` | `billing:read` | Revenue/cost/margin report |
| POST | `/api/v1/margins/rebuild` | `billing:write` | Rebuild the margin read model |

Staff see all charges, statements and invoices of the tenant. A customer account
only sees records whose `customer_id` matches the account, which is why
`createCharge` takes the customer id from the event. Rate-card management,
statement generation/locking and invoicing are staff-only.

## Tests

- `src/pricing.test.ts`: unit coverage for every basis, minimums, matching
  precedence, route/date filters and rounding.
- `src/rate-repository.integration.test.ts`: database coverage for cards, rules,
  updates, quoting and the charge snapshot/idempotency.
- `src/rate-routes.integration.test.ts`: HTTP coverage for create/list/update,
  quoting, 422 for no match and 403 for missing permissions.
- `src/rate-card-versions.integration.test.ts`: version copy, status flow,
  invalid transitions, scope activation, immutable history and permissions.
- `src/charge-preview.integration.test.ts`: dry-run preview by order and draft
  input, fallback, 404, permissions and no-write assertions.
- `src/customer-order-preview.integration.test.ts`: customer draft preview,
  forced customer, flat fallback, validation, permissions and no side effects.
- `src/quote-pdf.test.ts`: quote PDF validity, metadata and non-Latin-1 names.
- `src/customer-quote-pdf.integration.test.ts`: PDF headers, preview amount,
  forced customer, flat fallback, validation and no side effects.
- `src/aging.integration.test.ts`: aging boundaries, multi-currency, locked
  statements without invoices, default date and permissions.
- `src/customer-outstanding.integration.test.ts`: per-currency invoice totals,
  tenant/customer isolation, empty results and route permissions.
- `src/billing-service.test.ts`: customer reference query covers all billing
  tables and returns boolean results.
- `src/customer-references.integration.test.ts`: each billing table triggers a
  customer reference, no-reference false and tenant isolation.
- `src/fx-rates.integration.test.ts`: FX upsert precision/audit, list filters,
  validation, conversion date handling, tenant isolation and permissions.
- `src/fx-rate.test.ts`: latest-rate selection, same-currency identity, rounding
  and missing-rate 404/422 behavior.
- `src/fx-document-conversion.integration.test.ts`: statement/invoice/margin base
  conversion, per-date margin aggregation, missing-rate 422, permissions and
  tenant isolation.
- `src/driver-expenses.integration.test.ts`: driver assignment checks, submit
  validation, billing filters, review transitions, audit and tenant isolation.
- `src/credit-notes.integration.test.ts`: partial/full credits, cumulative cap,
  currency, validation, 404 and permissions.
- `src/surcharge-routes.integration.test.ts`: rule create/list/archive,
  fixed/percent validation and permissions.
- `src/surcharge-delivery.integration.test.ts`: matching by customer/route/date,
  multi-currency, expired/inactive/cross-tenant exclusion and event emission.
- `src/surcharge-index-delivery.integration.test.ts`: fixed/percent/indexed
  calculations, latest index period, missing index skip and replay idempotency.
- `src/index-rates.integration.test.ts`: index rate create/list, duplicate and
  range validation, permissions and tenant isolation.
- `src/carrier-reconciliation.integration.test.ts`: aggregation, missing
  revenue/cost flags, multi-currency, date/carrier filters and permissions.
- `src/budget.integration.test.ts`: budget CRUD, duplicate/validation handling,
  budget-vs-actual totals, utilization, no-budget currencies and empty data.
- `src/dispute.integration.test.ts`: dispute creation, tenant isolation, status
  transitions, filters and permissions.
- `src/cost-allocation.test.ts`: all three bases, remainder distribution, zero
  metrics, zero total and invalid inputs.
- `src/cost-allocation.integration.test.ts`: rule CRUD, duplicate names,
  preview totals, 422 for missing/archived rules and zero weights, permissions.
- `src/dunning.integration.test.ts`: policy CRUD, duplicate names, largest
  applicable policy, invoices without a policy, tenant isolation and permissions.
- `src/tax.test.ts`: exclusive/inclusive tax, half-up rounding, zero values,
  invalid input and rate selection by specificity/window.
- `src/tax.integration.test.ts`: tax-rate CRUD, duplicate names, preview
  selection, inclusive/exclusive totals, 422 no match, isolation and permissions.
- `src/module.integration.test.ts`: `shipment.delivered` pricing and the flat
  fallback.
- `src/routes.integration.test.ts`: charge list scoping for staff and customers.
- `src/statement-csv.test.ts`: CSV headers, amount formatting and escaping.
- `src/invoice-pdf.test.ts`: PDF validity, metadata, pagination and Latin-1
  replacement.
- `src/invoice-pdf.integration.test.ts`: PDF headers, owning-customer scope,
  staff permission, tenant isolation and unknown invoices.
- `src/invoice-tax.integration.test.ts`: inclusive/exclusive tax persistence,
  half-up rounding, global-rate selection, no-rate fallback and idempotent
  re-issuing.
- `src/statement-service.integration.test.ts`: generation, draft refresh,
  locking, overlapping-charge conflict, invoicing and CSV data.
- `src/statement-routes.integration.test.ts`: HTTP generation/lock/invoice,
  customer scoping, permissions, validation and exports.
- `src/statement-schedule.test.ts`: weekly/monthly windows, year rollover and
  month-end clamping.
- `src/statement-schedule.integration.test.ts`: schedule CRUD, duplicate scope,
  due filtering, draft generation, empty-customer skips, cadence advancement,
  inactive/future schedules and tenant isolation.
- `src/margin-service.integration.test.ts`: read-model rebuild, cost attribution,
  currency/period filters, margin math and charge replay idempotency.
- `src/margin-routes.integration.test.ts`: cost entry, margin report, filters,
  permissions, validation and rebuild.
- `src/carrier-settlement.integration.test.ts`: automatic PENDING creation,
  settlement transitions, filters, audit, permissions and tenant isolation.

Database-backed tests skip when no database is reachable.
