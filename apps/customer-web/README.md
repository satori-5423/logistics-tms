# Customer web

Customer portal and public tracking page for the logistics TMS.

## Stack

React 19, MUI 7, TanStack Router/Query, Vite. Shared UI, i18n and HTTP code comes from
`@logistics/ui-kit`, `@logistics/i18n` and `@logistics/api-client`.

## Layout

```
src/
  auth.tsx          access/refresh token storage, /auth/me bootstrap, single-flight refresh, logout
  router.tsx        route table, authenticated shell, auth pages and public tracking layout
  components.tsx    loading and error blocks
  pages/            one component per route, including the password reset pages
  features/<name>/  feature-specific helpers and locale catalogs
```

Locale catalogs live in `src/features/<name>/i18n/{en,zh-CN,ja}.json`. Shell auth strings are
reused from `packages/ui-kit/i18n`, which `main.tsx` merges into the shared bundle. `main.tsx`
also merges the feature catalogs at startup, and `npm run check:i18n` enforces key parity. Every
user-visible string must come from `t()`.

## Routes

| Path | Page |
| --- | --- |
| `/login`, `/register` | sign-in and customer registration |
| `/forgot-password`, `/reset-password` | password reset request and confirmation |
| `/orders`, `/orders/$orderId` | customer orders, drafts and approval submission, self-service order creation and reorder, tracking timeline and POD downloads |
| `/inventory` | in-stock inventory allocated to the customer's orders |
| `/notifications` | notification inbox with per-item and bulk mark-as-read |
| `/appointments` | dock appointment booking, cancellation and status list |
| `/reports` | customer-scoped order summary, service KPIs and operations |
| `/billing` | charges, statements and invoices with CSV export |
| `/account` | profile and customer binding status |
| `/track`, `/track/$waybillNo` | public tracking, no sign-in required |

## Inventory

`/inventory` (navigation label "Inventory") lists the customer's allocated stock from
`api.customer.stock()`. Each card shows the item name (falling back to `itemId`), a shortened
`warehouseId`, the batch (or `-` when empty), the allocated quantity and a link to the matching
order detail page `/orders/$orderId`. Loading, empty and API error states reuse the shared
feedback blocks, so 401/409 responses are localised through the common error catalog.

## Tenant branding

`main.tsx` wraps the portal in `BrandingProvider`, which loads public tenant branding once via
`api.branding()` with react-query (5 minute success cache, immediate errors, short gc time and a
60 second retry while errored; loading and failures fall back to `Logistics TMS` without blocking
sign-in or tracking). Valid
branding sets `document.title` to `brandName` and overrides the MUI theme's `primary.main` when
`primaryColor` is a `#RRGGBB` value (with matching contrast and light/dark shades). `logoUrl` is
only rendered when it is an `http(s)` URL or a same-origin `/` path; protocol-relative,
`javascript:`, `data:` and malformed values are dropped. The `BrandMark` component shows the
logo (or just the brand name) in the authenticated AppShell, the public tracking layout, the
auth frame shared by login/register/forgot/reset, and the public tracking page; `supportNote`
is shown on the auth pages and public tracking page when present.

## Session handling

`auth.tsx` builds the session provider from the shared `createAuthCore` in `@logistics/ui-kit`
with `storagePrefix: "logistics.customer"`, so `logistics.customer.token` and
`logistics.customer.refreshToken` live in `localStorage`, separate from the other apps. API
calls are wrapped with `withRefreshRetry`: the first `401` triggers one single-flight
`auth.refresh`, the rotated tokens are persisted and the original request is replayed. A
bootstrap `/auth/me` failure only clears the session on `401`/`403`; network and `5xx` errors
keep the stored tokens. When the refresh fails, the session is cleared and the shell routes the
visitor back to `/login`. Signing out clears storage first and then revokes the refresh token with
`auth.logout(refreshToken)`.

Password reset links may use either `/reset-password?token=...` or the development convenience
`/login?resetToken=...`; both are read by `features/auth/reset.ts`.

## Order drafts and approval

The order form can save a draft through `api.customer.orders.createDraft` while keeping the
direct create action. A `DRAFT` order can be edited with `updateDraft` and submitted with
`submitDraft`; `PENDING_APPROVAL` orders are read-only and show the waiting notice, while a
rejected draft shows the staff note returned in `approvalNote`.

The create/draft dialog also shows an estimated freight preview from
`api.customer.orders.preview`. Requests are debounced by 500 ms and stale responses are
dropped, and preview failures never block creating or saving a draft. Once the preview input is
valid, `Download quote` fetches a PDF from `api.customer.orders.quotePdf` named
`freight-quote-YYYY-MM-DD.pdf`.

While lines are complete, the dialog also checks multi-warehouse availability with
`api.customer.orders.source`, lists up to three suggestions with generic availability labels
(no shortage quantities are displayed) and lets the customer apply a suggested warehouse with
one click. When no warehouse can fully cover the order, a generic insufficient-stock notice is
shown.

## Dock appointments

`/appointments` lists the customer's dock bookings from `api.customer.appointments.list`.
The page books a warehouse/dock/time window with `create` (optional carrier and waybill) and
shows a success toast, then cancels `BOOKED` slots after confirmation with `cancel`, refreshing
the list and showing another toast.

## Reports

`/reports` shows customer-scoped reporting for a date range. Summary rows come from
`api.customer.reports.summary` (grouped by day or route), KPIs such as OTIF, perfect-order and
exception rates from `reports.kpi`, and optional operational timings from `reports.operations`
(grouped by day or warehouse). The API enforces the caller's own customer scope.

## Billing data

`GET /api/v1/charges`, `/api/v1/statements` and `/api/v1/invoices` are customer-aware: a
principal with `customerId` only sees its own records, while unbound customer accounts and
staff without `billing:read` receive `403`. The billing page therefore queries only for bound
accounts and shows the pending notice otherwise.

The page lists charges, period statements and issued invoices. Each statement and invoice can
be opened for its line details and exported as CSV through `exportStatementCsv` /
`exportInvoiceCsv`; the browser download is triggered client-side by
`features/billing/download.ts`.

## Account and notifications

The account page shows the profile and customer binding. Bound customers can manage their
address book through `api.customer.addresses` (create, edit and delete with confirmation) and
create, rotate or revoke self-service API keys through `api.customer.apiKeys`; the plaintext
token is shown once after creation or rotation. Customer administrators additionally get a team user section backed
by `api.customer.users` for creating members and toggling admin/active state. The page also
lists the notification preferences returned by `api.notifications.preferences`; each event
type has in-app and email switches saved with `api.notifications.updatePreference`, with
per-row saving and feedback.

## Notifications inbox

`/notifications` lists the current user's in-app notifications from `api.notifications.list`,
newest first. Unread entries can be marked with `markRead` or all at once with `markAllRead`;
the page title shows the unread count and updates the query cache immediately.

## Proof of delivery

When an order has a waybill, its detail page lists the POD attachments with
`api.tracking.listPods(waybillNo)` and downloads each one through
`api.tracking.downloadPod(waybillNo, fileId)`. The API only returns PODs of the bound
customer's own orders. Download names are built from the waybill, POD kind and id by
`features/tracking/pod.ts`.

## PWA

`public/manifest.webmanifest` and `public/icon.svg` make the portal installable. A minimal
`public/sw.js` (`customer-shell-v1`) only handles same-origin `GET` requests: navigations are
network-first with an app-shell fallback, same-origin static assets are cache-first and written
to the runtime cache on first hit, and `/api/` requests always go to the network. `main.tsx`
registers the worker on load in production builds only and ignores registration failures.

