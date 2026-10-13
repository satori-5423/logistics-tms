# Master data module (mdm)

Owns customers, warehouses, carriers and items in schema `mdm`. Other modules store
master-data ids only and read records through `MdmPort`; they never query `mdm.*` tables.

## HTTP API

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/mdm/customers` | `mdm:read` | Paged customer search |
| POST | `/api/v1/mdm/customers` | `mdm:write` | Create a customer |
| PATCH | `/api/v1/mdm/customers/:id` | `mdm:write` | Update customer fields |
| POST | `/api/v1/mdm/customers/:id/archive` | `mdm:write` | Archive a customer |
| GET | `/api/v1/mdm/warehouses` | `mdm:read` | List warehouses |
| POST | `/api/v1/mdm/warehouses` | `mdm:write` | Create a warehouse |
| PATCH | `/api/v1/mdm/warehouses/:id` | `mdm:write` | Update warehouse fields |
| POST | `/api/v1/mdm/warehouses/:id/archive` | `mdm:write` | Archive a warehouse |
| GET | `/api/v1/mdm/carriers` | `mdm:read` | List carriers |
| POST | `/api/v1/mdm/carriers` | `mdm:write` | Create a carrier |
| PATCH | `/api/v1/mdm/carriers/:id` | `mdm:write` | Update carrier fields |
| POST | `/api/v1/mdm/carriers/:id/archive` | `mdm:write` | Archive a carrier |
| GET | `/api/v1/mdm/items` | `mdm:read` | Paged item search |
| POST | `/api/v1/mdm/items` | `mdm:write` | Create an item |
| PATCH | `/api/v1/mdm/items/:id` | `mdm:write` | Update item fields |
| POST | `/api/v1/mdm/items/:id/archive` | `mdm:write` | Archive an item |

## Update semantics

- `PATCH` takes a partial body. At least one recognised field is required; unknown
  fields are rejected with `VALIDATION_FAILED` (400).
- Optional text fields accept `null` to clear the stored value.
- Path ids must be UUIDs. An unknown id returns `NOT_FOUND` (404).
- Updating `code` (customer, warehouse, carrier) or `sku` (item) to an existing value
  returns `CONFLICT` (409).
- Successful updates write an audit entry through `ctx.ports.audit` with action
  `<entity>.update` and the changed field names.

## Archive semantics

`POST /:id/archive` sets `active = false`. It never deletes the row and never cascades:
orders, shipments and other aggregates that reference the id keep working and remain
readable. Archiving is idempotent and writes an audit entry with action
`<entity>.archive`.

`MdmPort` lookups intentionally keep returning archived records so historical
references can still be resolved. `getDefaultCarrier` selects only active carriers.

Warehouse and carrier DTOs expose `active`. Customer and item DTOs do not expose it
yet; adding it is an additive contract change and should be proposed separately if
the API needs to surface archive state for those two entities.

## Migrations

- `0001_mdm.sql` creates the four tables.
- `0002_mdm_active.sql` adds `active` to customers and items (warehouses and carriers
  already had it).

## Tests

- `src/schemas.test.ts` covers update-body validation.
- `src/repository.test.ts` covers row mapping.
- `src/routes.integration.test.ts` exercises the HTTP path against Postgres when
  `DATABASE_URL` is set; it creates the `mdm` schema from the migrations, seeds a
  random tenant and cleans up afterwards.
