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
- Task details use `api.driver.waybill(waybillNo)` and show the chronological timeline plus POD
  metadata (kind, note, receiver, capture time). Drivers can report status events with
  `api.driver.addEvent` and capture a POD photo/PDF with `api.driver.uploadPod`; both refresh the
  detail and show a success notice. Offline queues are a later phase.
- All strings are translated in `features/*/i18n/{en,zh-CN,ja}.json`; layouts target a 390px
  viewport first.

## Commands

```sh
npm -w @logistics/driver-web run dev
npm -w @logistics/driver-web run build
```

The service worker is registered in production builds only and caches the app shell plus
same-origin static assets at runtime; `/api/` requests always go to the network.
