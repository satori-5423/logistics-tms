# Module: Inbound and inventory

Owner: `logistics-agent-inbound`

## Purpose

Stock on hand, allocation to orders, holds, adjustments and warehouse receipts. Owns the
stock ledger that all availability decisions are based on.

## Data

- `inbound.stock`, `inbound.allocation` (with allocation expiry)
- `inbound.stock_hold` - active holds reduce available quantity
- `inbound.stock_adjustment` - PENDING/APPROVED/REJECTED manual adjustments
- `inbound.replenishment_rule`
- `inbound.allocation_policy` - tenant-default or per-warehouse FEFO/FIFO/LIFO
- `inbound.kit`, `inbound.kit_component` - assemble/disassemble kits
- `inbound.return_receipt`, `inbound.return_line` - returns and dispositions
- `inbound.asn`, `inbound.asn_line`, `inbound.dock_appointment`

No cross-schema foreign keys.

## Contracts

Provides `StockPort`: receive, check, allocate, release, commit, list.

## Events

Publishes `stock.received` on every path that increases stock (receiving, adjustment
approval, return disposition, kit assembly). The orders module consumes it to auto-fulfil
waiting backorders.

## HTTP API

- Stock: `GET /api/v1/stock`, `POST /api/v1/stock/receive`
- ASN/receiving: `/api/v1/inbound/asns`, `/:id/receive`, `/:id/cancel`,
  `POST /api/v1/inbound/receive-by-sku`, `/api/v1/inbound/dock-appointments`
- Policies: `/api/v1/inbound/allocation-policy`, `/api/v1/inbound/replenishment-rules`,
  `/api/v1/inbound/replenishment/suggestions`
- Inventory: `/api/v1/inbound/stock-aging`, `/stock-holds`, `/stock/:stockId/holds`,
  `/stock-holds/:id/release`, `/stock-adjustments`, `/:id/approve`, `/:id/reject`
- Allocation: `POST /api/v1/inbound/allocations/release-expired` (external scheduler)
- Kits: `/api/v1/inbound/kits`, `/:id/assemble`, `/:id/disassemble`
- Returns: `/api/v1/inbound/returns`, `/:id/dispose`
- Serials: `/api/v1/inbound/serials` (`/:serialNo`, `/history`, `/outbound`, `/return`)
- Valuation/transfers/counts: `/api/v1/inbound/stock-valuation`, `/transfers`,
  `/cycle-counts`

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Labour planning, slotting optimisation, scan-based mobile workflows.
