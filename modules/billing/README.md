# Billing module

Freight charges for delivered shipments. Owns schema `billing`, consumes
`shipment.delivered`, and implements `BillingPort`.

## Tables

| Table | Purpose |
| --- | --- |
| `billing.charge` | One freight charge per delivered order, with the pricing snapshot |
| `billing.rate_card` | Named price list, either customer-specific or tenant-default |
| `billing.rate_rule` | A price line inside a rate card |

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

## HTTP API

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/charges` | `billing:read`, or a bound customer | List charges |
| POST | `/api/v1/charges/quote` | `billing:read` | Quote a shipment without charging it |
| GET | `/api/v1/rate-cards` | `billing:read` | List rate cards |
| POST | `/api/v1/rate-cards` | `billing:write` | Create a rate card |
| PATCH | `/api/v1/rate-cards/:id` | `billing:write` | Update or deactivate a card |
| GET | `/api/v1/rate-cards/:id/rules` | `billing:read` | List a card's rules |
| POST | `/api/v1/rate-rules` | `billing:write` | Create a rule |
| PATCH | `/api/v1/rate-rules/:id` | `billing:write` | Update or deactivate a rule |

Staff see all charges of the tenant. A customer account only sees charges whose
`customer_id` matches the account, which is why `createCharge` takes the
customer id from the event. Rate-card management and quoting are staff-only.

## Tests

- `src/pricing.test.ts`: unit coverage for every basis, minimums, matching
  precedence, route/date filters and rounding.
- `src/rate-repository.integration.test.ts`: database coverage for cards, rules,
  updates, quoting and the charge snapshot/idempotency.
- `src/rate-routes.integration.test.ts`: HTTP coverage for create/list/update,
  quoting, 422 for no match and 403 for missing permissions.
- `src/module.integration.test.ts`: `shipment.delivered` pricing and the flat
  fallback.
- `src/routes.integration.test.ts`: charge list scoping for staff and customers.

Database-backed tests skip when no database is reachable.
