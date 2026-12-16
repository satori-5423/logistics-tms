# Module: Orders

Owner: `logistics-agent-orders`

## Purpose

Sales order intake and lifecycle. Owns the order state machine and snapshots line item
names so it never reads mdm tables at read time.

## Data

- `orders.sales_order`, `orders.sales_order_line`
- `orders.order_revision` - immutable snapshots written after state-changing operations
- `orders.order_template` - recurring order definitions
- `orders.order_attachment` - references to platform files

No cross-schema foreign keys. Other modules store ids only.

## Contracts

Consumes `mdm`, `stock`, `outbound`, `transport`.

## Events

Publishes `order.created`, `order.allocated`, `order.shipped`, `order.cancelled`.
Consumes `shipment.delivered` to mark the order delivered and `stock.received` to
auto-fulfil waiting backorders.

## HTTP API

- Orders: list/get/create, `allocate`, `ship`, `cross-dock` (direct ship from matching
  inbound stock without putaway), `cancel`, `split`, `merge`
- Backorders: `POST /:id/backorder`, `GET /:id/backorders`, `POST /:id/backorders/:backorderId/cancel`
- Import: `POST /api/v1/orders/import`, `/import/validate` (dry-run report)
- History: `GET /api/v1/orders/:id/revisions`, `GET /api/v1/orders/:id/timeline`
- Templates: `/api/v1/order-templates`, `/due`, `/:id/instantiate`
- Attachments: `GET/POST /api/v1/orders/:id/attachments`, `DELETE .../:attachmentId`
- Customer self-service: `GET/POST /api/v1/customer/orders`, `GET /api/v1/customer/orders/:id`
  (role `customer`, forced to the caller's `customerId`)

## Non-goals

Anything outside this module's schema. Blocking needs in another module become issues.

## Next steps

Partial fulfilment, amendment/approval flow, allocation priority rules.
