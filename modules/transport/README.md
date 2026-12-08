# Module: transport

Waybills, carrier assignment and transport status. Provides `TransportPort`.

## Data

- `transport.waybill` - one waybill per order, with the carrier snapshot, the
  selection strategy and the selection reason.
- `transport.carrier_policy` - optional per tenant carrier selection strategy
  (`LOWEST_PRICE`, `FASTEST`, `SPECIFIED`) and the preferred carrier used by
  `SPECIFIED`.

No cross-schema foreign keys; other modules are referenced by id only.

## Carrier selection

`src/carrier-selection.ts` is a pure decision function; it never touches the
database, which keeps every strategy unit-testable.

Candidate facts (lane, transit days, price) are supplied by the caller; today
the only candidates are the carrier requested by the caller, the carrier
configured in the policy and mdm's default carrier. Rate quotes from mdm are
pending the contract addition tracked as issue #36, after which candidates with
`transitDays`/`amountMinor` simply join the same list.

Rules:

- No policy: keep the caller's carrier (`CALLER`), otherwise mdm's default
  carrier (`DEFAULT`).
- `LOWEST_PRICE`: cheapest quote in its own currency, ties broken by the
  shorter transit time. Amounts in different currencies are never compared.
- `FASTEST`: shortest transit time, ties broken by the cheaper quote.
- `SPECIFIED`: the caller's carrier wins, then the configured carrier.
- When the strategy has no data to compare (no quote, no transit time) or the
  configured carrier is unavailable, the decision falls back to the caller's
  carrier and then to mdm's default carrier, and the fallback is recorded in the
  reason instead of failing the shipment.

Every waybill stores `selection_strategy` and `selection_reason` (English ASCII
text) so the choice can be explained later. `estimated_delivery` uses the chosen
transit time and defaults to three days when it is unknown.

## HTTP API

- `GET /api/v1/waybills`, `GET /api/v1/waybills/:waybillNo`
- `GET /api/v1/transport/carrier-policy` (`transport:read`)
- `PUT /api/v1/transport/carrier-policy` (`transport:write`)

## Ports

Consumes `ReferencePort` (waybill numbers), `MdmPort` (default carrier, later
rate quotes) and the event bus. Provides `TransportPort`.

## Events

Publishes `waybill.created`.

## Non-goals

Rate tables, customer pricing and invoicing belong to mdm/billing; transport only
consumes quotes. Anything outside the `transport` schema stays out of this
module.
