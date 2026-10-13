# Customer web

Customer portal and public tracking page for the logistics TMS.

## Stack

React 19, MUI 7, TanStack Router/Query, Vite. Shared UI, i18n and HTTP code comes from
`@logistics/ui-kit`, `@logistics/i18n` and `@logistics/api-client`.

## Layout

```
src/
  auth.tsx          token storage, /auth/me bootstrap, login/register/logout
  router.tsx        route table, authenticated shell and public tracking layout
  components.tsx    loading and error blocks
  pages/            one component per route
  features/<name>/  feature-specific helpers and locale catalogs
```

Locale catalogs live in `src/features/<name>/i18n/{en,zh-CN,ja}.json`. They are merged into the
shared bundle at startup by `main.tsx`, and `npm run check:i18n` enforces key parity. Every
user-visible string must come from `t()`.

## Routes

| Path | Page |
| --- | --- |
| `/orders`, `/orders/$orderId` | customer orders and tracking timeline |
| `/billing` | charges plus the invoice download placeholder |
| `/account` | profile and customer binding status |
| `/track`, `/track/$waybillNo` | public tracking, no sign-in required |

## Billing data

`GET /api/v1/charges` is customer-aware: a principal with `customerId` receives only its own
charges, while unbound customer accounts and staff without `billing:read` receive `403`. The
billing page therefore queries only for bound accounts and shows the pending notice otherwise.
The invoice download button stays disabled until the billing module publishes its invoice API
(#18).
