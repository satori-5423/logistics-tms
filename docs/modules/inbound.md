# Module: Inbound and inventory

Owner: `logistics-agent-inbound`

## Purpose

Stock on hand, allocation to orders and release. Owns the stock ledger that all availability decisions are based on.

## Data

inbound.stock, inbound.allocation

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Provides `StockPort`: receive, check, allocate, release, list.

## Events

None yet; stock updates are synchronous by design.

## HTTP API

GET /stock, POST /stock/receive

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

ASN and receipts, putaway, cycle counting, transfers, batch/expiry allocation policy, safety stock.
