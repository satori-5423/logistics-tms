# @logistics/ui-kit

Shared Material Design (MUI 7) building blocks for the admin console and the customer portal.

## Components

- `AppShell` - fixed app bar plus navigation drawer. The drawer is permanent from the `md` breakpoint up and
  becomes a temporary drawer with a menu button on narrow screens. `menuLabel` is optional so existing shells keep
  working; it falls back to the brand for the toggle's accessible name.
- `Page` - page header with a title, optional subtitle and action slot.
- `MetricCard` - compact KPI card with a label, value, optional hint and icon. It shows a skeleton while loading.
- `EmptyState` - centered placeholder for empty tables, missing permissions or not-yet-loaded data.
- `DataTable` - MUI Data Grid wrapper that reuses the shared translation keys.
- `StatusChip` - status chip whose label comes from the `status.*` translation keys.
- `RouteMap` - dependency-free SVG route map. It fits ordered coordinates into the responsive container, draws the
  polyline and endpoint markers, and offers zoom/reset controls. With fewer than two valid coordinates it renders the
  supplied placeholder or `EmptyState`; all visible labels come from `labels`.

## Dashboard helper

`summarizeDashboard` derives the dashboard KPI values from the existing list endpoints (`orders`, `waybills`, `stock`,
`charges`). Keeping the aggregation pure makes it testable without a browser or network. The dashboard does not need a
dedicated API contract.

## Session retry helper

`withRefreshRetry` wraps a nested API client so the first `401` on any call refreshes the session once and retries that
same call. The refresh callback must use an unwrapped client to avoid recursion. The admin auth provider uses it for
access-token renewal, logout revocation and the password reset endpoints exposed by `@logistics/api-client`.

## Locale resources

`ui-kit/i18n/{en,zh-CN,ja}.json` holds shell and dashboard strings. `main.tsx` merges `uiKitResources` into the feature
catalogs before creating i18next, so the same parity check covers these files.
