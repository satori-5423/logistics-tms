# Pagination conventions

Audit for issue #280. All paginated list endpoints use the shared
`PageQuerySchema` / `pageOf` contract from `@logistics/contracts`:

- Query: `page` integer >= 1 default `1`; `pageSize` integer 1..200 default `20`;
  optional `q` trimmed to at most 200 characters. Coerced from query strings;
  invalid values return `400 VALIDATION_FAILED`.
- Response: `{ items, page, pageSize, total }` where `total` is the full count
  matching the same filters before pagination.
- Ordering is deterministic (`created_at desc` with stable tie-breakers or
  explicit sort order documented by the endpoint).
- Customer-scoped list routes keep the same semantics and restrict `total` to
  the caller's records.

## Paginated endpoints

| Endpoint | Query | Ordering |
| --- | --- | --- |
| `GET /api/v1/mdm/customers` | `page`, `pageSize`, `q` (name/code) | `created_at desc` |
| `GET /api/v1/mdm/items` | `page`, `pageSize`, `q` (name/sku) | `created_at desc` |
| `GET /api/v1/mdm/carrier-rates` | `page`, `pageSize`, plus carrier/route/validity/active filters | `CarrierRateList` repository order |
| `GET /api/v1/orders` | `page`, `pageSize`, `q`, `status`, `customerId` | `created_at desc` |
| `GET /api/v1/customer/orders` | same `ListOrdersQuery` scoped to bound customer | `created_at desc` |

## Bounded lists

Other collection endpoints return `{ items }` with a fixed safety cap (commonly
200, 500 or 1000 rows) and do not accept `page`/`pageSize`; mixing pagination
parameters into those endpoints is not supported. New endpoints that can grow
without bound must use `PageQuerySchema` and `pageOf` instead of ad-hoc query
schemas.

Contract-level schema tests live in `contracts/src/common.test.ts`.
