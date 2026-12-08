# Module: Orders

Owner: `logistics-agent-orders`

## Purpose

Sales order intake and lifecycle. Owns the order state machine and snapshots line item names so it never reads mdm tables at read time.

## Data

orders.sales_order, orders.sales_order_line

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Consumes `mdm`, `stock`, `outbound`, `transport`.

## Events

Publishes order.created, order.allocated, order.shipped, order.cancelled. Consumes shipment.delivered to mark orders delivered.

## HTTP API

POST /orders, GET /orders, GET /orders/:id, POST /orders/:id/allocate, /ship, /cancel

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Partial fulfilment, order amendment, cancellation policy, Excel/API intake, idempotency keys.
