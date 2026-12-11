# Driver web

Mobile-first PWA for drivers: sign in with a driver account, see assigned waybills and open the
timeline and proof-of-delivery metadata for each task.

## Stack

React 19, MUI 7, TanStack Router/Query, Vite. Shared UI, i18n and HTTP code comes from
`@logistics/ui-kit`, `@logistics/i18n` and `@logistics/api-client`.

## Layout

```
public/
  manifest.webmanifest  installable PWA metadata
  sw.js                 minimal app-shell service worker
src/
  auth.tsx              driver-only session, refresh tokens and /auth/me bootstrap
  router.tsx            login, task list, task detail
  pages/                route components
  features/<name>/      helpers and locale catalogs
```

## Behaviour

- `auth.tsx` builds the session provider from the shared `createAuthCore` in `@logistics/ui-kit`
  with `storagePrefix: "logistics.driver"` and the `isDriverPrincipal` validator. Login rejects
  principals without the `driver` role, revoking the new refresh token and showing a localized
  access error.
- Tokens live under `logistics.driver.*`; reloads restore the session through `/auth/me`, and
  the first `401` refreshes once with `withRefreshRetry`. Only a 401/403 from `/auth/me` clears
  the session; network or 5xx failures keep the stored tokens.
- Unauthenticated visits to protected URLs are replaced with `/login` once bootstrap finishes.
- The task list uses `api.driver.waybills()` with a refresh button and pull-to-refresh on touch.
- The task list's scan action opens a dialog that tries `BarcodeDetector` plus
  `navigator.mediaDevices.getUserMedia` to read a barcode, falling back to manual waybill entry
  when the API is unsupported, permission is denied, no camera exists or detection fails. Input is
  trimmed, required and limited to 64 characters; an exact match against the loaded assigned
  waybills navigates to `/tasks/$waybillNo`, otherwise a localized "no assigned waybill" error is
  shown without calling any API. Camera tracks are stopped on close, on success and on unmount.
- Task details use `api.driver.waybill(waybillNo)` and show the chronological timeline plus POD
  metadata (kind, note, receiver, capture time). Drivers can report status events with
  `api.driver.addEvent` and capture a POD photo/PDF with `api.driver.uploadPod`; both refresh the
  detail and show a success notice. Offline queues are a later phase.
- A Messages block on the task detail loads the waybill thread with `api.driver.messages`
  (oldest first), renders driver and dispatch bubbles with timestamps, and sends trimmed
  1..1000-character replies through `api.driver.sendMessage`. Messages are not queued offline;
  an offline notice with Retry is shown instead.
- An Expenses block lists the waybill's reported expenses (category, formatted amount, date,
  status and notes) via `api.driver.expenses`. `Report expense` accepts toll/fuel/parking/other,
  parses the amount with the selected currency's Intl fraction digits into minor units
  (`CNY`/`USD`/`EUR` two decimals, `JPY` zero), and submits through `api.driver.addExpense`
  before refreshing the list.
- All strings are translated in `features/*/i18n/{en,zh-CN,ja}.json`; layouts target a 390px
  viewport first.

## Offline queue

Event reports and POD uploads are stored in an IndexedDB queue (`features/offline/`) when the
browser reports offline or the request fails with a network error, 408/429 or 5xx. Other 4xx
responses stay visible as form errors and are never queued. The storage adapter is replaceable
(`OfflineQueueStorage`, with a memory implementation for tests); each item keeps id, creation
time, attempts, status (`pending`/`failed`), last error and payload.

Queue items carry an `owner` (`tenantId:userId`). The provider only loads, shows and syncs the
signed-in principal's items and reloads when the account changes, so user A's pending actions
stay hidden from user B and reappear (still pending) when A signs back in.

The queue syncs FIFO on app start, on the browser `online` event, from the Retry now button,
on task-list refresh and when opening a task detail. Sync is single-flight: concurrent callers
share one run. Network/5xx errors stop the current round and keep items pending; permanent 4xx
errors mark the item failed so it can be retried or removed from the banner. Successful items
are removed and invalidate driver queries. The shell shows an offline/pending banner, a
pending count on task list/detail, a sync confirmation, and the list of failed items.

Known limitation: driver event and POD endpoints have no idempotency keys. If the server applied
a request but the response was lost, retrying from the queue can create a duplicate event or
POD. The queue orders requests and keeps attempts, but it cannot deduplicate server-side.

## Commands

```sh
npm -w @logistics/driver-web run dev
npm -w @logistics/driver-web run build
```

The service worker is registered in production builds only and caches the app shell plus
same-origin static assets at runtime; `/api/` requests always go to the network.
