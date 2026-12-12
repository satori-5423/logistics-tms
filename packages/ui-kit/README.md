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
  supplied placeholder or `EmptyState`; all visible labels come from `labels`. It also accepts optional replay
  `progress` and `progressLabel` props; see the route map replay section below.

## Route map replay

`RouteMap` accepts optional `progress` (a fraction from 0 to 1) and optional `progressLabel`. When `progress` is
provided, the complete route is drawn in the muted `text.disabled` stroke while the traveled portion and an
interpolated circular marker use the primary color. Values outside 0..1 are clamped and `NaN` renders as 0. The
marker carries a `data-progress` attribute for tests and an accessible `aria-label` when `progressLabel` is supplied.
Progress 0 and 1 place the marker on the first and last points respectively. Omitting `progress` keeps the original
single-color path and markers unchanged. The fewer-than-two-points empty state and zoom/reset controls are unaffected.

## Charts

Dependency-free themed SVG charts use the MUI theme palette and the `common.empty` translation key for empty states.
They render responsive `viewBox` SVGs at `width="100%"` on rounded `background.paper` surfaces, with `divider` grid
lines and `text.secondary` axes/labels; no colors are hard-coded, so light and dark themes both work. Every chart carries
`role="img"` and `aria-label`.

- `LineChart`: props `series` (`{ label, values }[]`), optional `categories`, `height` (default 240) and `ariaLabel`.
  Series colors rotate through `primary`, `secondary`, `success`, `warning`, `error` and `info`. The empty state renders
  when there are no series or no series has at least two values.
- `BarChart`: props `items` (`{ label, value }[]`), optional `height` (default 240) and `ariaLabel`. Positive and
  negative values share a zero baseline; zero values render a zero-height bar, and an empty `items` array renders the
  empty state.
- `PieChart`: props `slices` (`{ label, value }[]`), optional `size` (default 240) and `ariaLabel`. Non-positive slices
  are ignored; empty or all-zero input renders the empty state. A simple legend lists the rendered slice labels.
- `chartValueRange`, `projectLinePoints`, `barRects`, `pieSliceLayouts` and `pieArcPath` are exported pure helpers for
  ranges, projection, proportions and arc paths.

## Print layouts

- `PrintInvoiceLayout` renders an A4 invoice: title/subtitle, metadata grid, line table, total and footer. It accepts
  preformatted values and a barcode-free A4 print stylesheet; it does not fetch or format data.
- `PrintLabelLayout` renders a 100x150mm shipping label: waybill heading, barcode/QR slot, receiver and sender blocks,
  optional metadata and footer.
- Both components take `id` (useful for tests) and `printStyles` (default true). The print stylesheet hides everything
  except the layout, sets `@page` to A4 or `100mm 150mm`, and forces black-on-white. Mount only one print layout at a
  time because `@page` is global.
- All labels and values come from props; no business copy is hard-coded. `printLayouts.test.tsx` covers static invoice
  and label output, including empty invoice lines.

## Timezone selector

`TimezoneSelect` is a controlled MUI Autocomplete for IANA time zones. It reads `Intl.supportedValuesOf("timeZone")`,
always includes `UTC`, and falls back to a small common-zone list when the runtime does not expose the API.

```tsx
<TimezoneSelect value={timeZone} onChange={setTimeZone} />
```

Props: `value`, `onChange`, optional `label`, `placeholder`, `ariaLabel`, `disabled`, `fullWidth` and `size`. Default
label/placeholder/no-options copy comes from the `timeZone.*` keys in the ui-kit bundle. Clearing the Autocomplete does
not call `onChange`; consumers keep the last valid zone until they select another. If the current value is not in the
runtime list (for example an alias such as `Asia/Calcutta`), it is prepended as the first option so the input never
renders blank. The component is not wired into a page yet.

## Error views and boundary

- `ErrorBoundary` catches render errors, calls `onError(error, info)` and renders `ServerErrorView` by default. A custom
  `fallback` element or `(error, retry) => ReactNode` renderer can replace it; `onRetry` runs after the boundary resets.
- `NotFoundView` and `ServerErrorView` are localized through `errors.*` in the ui-kit bundle. Both accept title,
  description, action label and action callback overrides.
- The admin root route wraps the shell in `ErrorBoundary` and uses `NotFoundView` as the root `notFoundComponent`, with
  a back-to-dashboard action. No API or page components changed.
- Error boundaries catch render/lifecycle errors only; async failures and event handlers still need their own error
  state. The `404`/`500` codes are visual labels, not status codes.

## Table layout persistence

`DataTable` accepts an optional `storageKey`. When provided, the grid shows its column manager and density selector, and
saves `{ version, columnVisibilityModel, orderedFields, density }` to `localStorage` under that key. Existing callers
that omit `storageKey` keep the previous behavior exactly: no toolbar, no storage reads or writes.

- Layout data is versioned; corrupt JSON, old versions and invalid density fall back to the defaults.
- Unknown columns are dropped and newly added columns are appended in their definition order.
- Visibility and density are controlled from the saved layout; column order is applied through the grid initial state.
- A `storage` event from another tab updates the layout with the last write winning. Language changes do not touch the
  key, so switching language does not reset the layout.
- `tableLayout.ts` holds the pure read/merge/serialize helpers and their tests.

## Toasts

`ToastProvider` wraps an app (or a subtree) and renders a queued MUI Snackbar/Alert. `useToast` exposes
`showToast` and `dismissToast`. Success/info toasts use `role="status"`; error toasts use `role="alert"`. The close
button uses the caller-provided `closeLabel`, so no user-facing text is hard-coded.

```tsx
import { ToastProvider, useToast } from "@logistics/ui-kit";

<ToastProvider closeLabel={t("common.close")}>
  <App />
</ToastProvider>;

const { showToast } = useToast();
showToast({ severity: "success", message: t("common.saved") });
showToast({
  severity: "error",
  message: error.message,
  action: { label: t("actions.retry"), onClick: retry },
});
```

Queue behavior: toasts render one at a time, the oldest first, with `maxToasts` (default 3) retaining the newest queue
entries. `autoHideDuration` can be set per toast; `null` keeps it until dismissed or the action runs. Providers are not
wired into the apps yet; pages can adopt `useToast` when they need cross-page feedback.

## Themes and design tokens

- `designTokens[themeMode]` exposes colors, spacing, radii and typography for `light` and `dark`.
- `spacingTokens` (`unit`, `xs`..`xxl`) and `radiusTokens` (`sm`, `md`, `lg`) are shared scales; `createAppTheme`
  feeds the unit into MUI spacing and the medium radius into `theme.shape.borderRadius`.
- `createAppTheme("light" | "dark")` returns a complete MUI theme. The existing `theme` export stays as the light theme
  for backwards compatibility; apps can adopt `createAppTheme` when they add a theme switch.
- Both palettes are covered by contrast tests for semantic colors and primary/secondary text on their surfaces.

```tsx
import { ThemeProvider } from "@mui/material";
import { createAppTheme } from "@logistics/ui-kit";

<ThemeProvider theme={createAppTheme("dark")}>{children}</ThemeProvider>;
```

The apps still render the light theme in this pass; a user-facing switch is a separate task.

## Dashboard helper

`summarizeDashboard` derives the dashboard KPI values from the existing list endpoints (`orders`, `waybills`, `stock`,
`charges`). Keeping the aggregation pure makes it testable without a browser or network. The dashboard does not need a
dedicated API contract. `Dashboard` also accepts optional `children`, rendered inside the page above the KPI grid; the
admin shell uses that slot for feature-owned cards such as the getting-started checklist.

## Session retry helper

`withRefreshRetry` wraps a nested API client so the first `401` on any call refreshes the session once and retries that
same call. The refresh callback must use an unwrapped client to avoid recursion. The admin auth provider uses it for
access-token renewal, logout revocation and the password reset endpoints exposed by `@logistics/api-client`.

## Shared download and CSV helpers

- `downloadBlob(filename, blob)` creates a temporary object URL and anchor, clicks it, removes the anchor and revokes
  the URL on the next tick.
- `escapeCsvCell(value)` converts to text (null/undefined become empty), prefixes a leading `=`, `+`, `-` or `@` with
  `'` to neutralise spreadsheet formula injection, then quotes cells containing commas, quotes or line breaks.
- Both are exported from `@logistics/ui-kit` for app-level migrations; existing app copies are intentionally unchanged
  in this pass.

## Shared validation helpers

`validation.ts` contains React-free form checks shared by the apps. Callers translate the returned codes with
`t()`; the helpers never produce user-facing copy.

- `isRequiredText(value, { max? })` trims `value`, rejects empty or whitespace-only text and applies the optional
  maximum to the trimmed length.
- `isValidEmail(value)` trims the address, requires a non-empty address matching `local@domain.tld` and caps it at 200
  characters, matching the backend email limit.
- `passwordProblem(value)` checks the raw value without trimming and returns `"tooShort"` below 8 characters,
  `"tooLong"` above 200 characters or `null`. The bounds mirror the platform registration/reset rules.
- `confirmPasswordProblem(password, confirmPassword)` compares the two values exactly and returns `"mismatch"` or
  `null`.
- `EMAIL_MAX_LENGTH`, `PASSWORD_MIN_LENGTH` and `PASSWORD_MAX_LENGTH` are exported for callers that need the same
  limits.
- The admin public auth pages (login, forgot password, reset password and accept invite) use these helpers. The
  customer and driver apps keep their local copies until their own migration issues.

## Shared storage helper and export hygiene

- `src/storage.ts` owns the `StorageLike` contract and `defaultStorage()`. Auth session persistence and `DataTable`
  layout persistence both import it. `defaultStorage()` returns `null` when `localStorage` is missing or its getter
  throws, so private-browsing failures fall back to in-memory state.
- Prop and option interfaces stay local to their module unless another file imports them. The package entry point
  re-exports only symbols used by apps, tests or documented helpers; internal-only declarations stay unexported so
  dead exports do not accumulate.

## Shared auth core

`createAuthCore` builds an app-scoped `AuthProvider` / `useAuth` pair around `@logistics/api-client`. It handles:

- prefixed session storage (`<prefix>.token`, `<prefix>.refreshToken`, `<prefix>.principal`; admin keeps
  `logistics.admin.*`),
- minimal principal caching: login/register/refresh and a successful `/me` persist the validated principal in its own
  key, reads re-run `validatePrincipal`, and `clearSession`/logout removes the token, refresh token and principal key,
- `me()` bootstrap where only `401`/`403` clears the session, while network/5xx keeps the token and cached principal so
  offline reloads stay on the current page; legacy token-only storage without a cached principal is still accepted,
- single-flight refresh wired through `withRefreshRetry`,
- login/register/logout and password reset helpers,
- configurable principal validation (`isInternalPrincipal`, `isDriverPrincipal`, `allowAnyPrincipal`),
- public-path guards (`isPublicAuthPath`, `shouldRedirectToLogin`).

The admin console creates its core in `apps/admin-web/src/auth.tsx`; customer and driver apps can migrate with their own
storage prefix, validator and public auth paths. `LoadingBlock` and `ErrorBlock` are exported from the same package so
pages no longer need local copies.

## Locale resources

`ui-kit/i18n/{en,zh-CN,ja}.json` holds shell and dashboard strings. `main.tsx` merges `uiKitResources` into the feature
catalogs before creating i18next, so the same parity check covers these files.

## Accessibility (WCAG 2.1 AA audit, 2026-12-09)

Scope: `AppShell`, `DataTable`, MUI form controls and dialogs used by the admin shell, and the shared state components.

Fixed in this pass:

- Palette contrast: `secondary`, `info` and `warning` were darkened so normal text meets 4.5:1 on both
  `background.default` and `background.paper`. `theme.test.ts` now guards the six semantic colors.
- `LanguageSwitcher` now uses the localized `common.language` key instead of a hard-coded English `aria-label`.
- `Page` renders its title as the page `h1`; `EmptyState` renders its title as `h2` and marks decorative icons
  `aria-hidden`.
- `AppShell` wraps navigation in a `nav` landmark, exposes `aria-expanded`/`aria-controls` on the mobile menu button,
  keeps `aria-current="page"` on the active item and gives the drawer an `id`.
- `DataTable` accepts an optional `ariaLabel` and forwards it to the Data Grid root.
- `MetricCard` exposes `aria-busy` while its value is loading.

Verified and left unchanged:

- MUI `TextField` associates visible labels with inputs; callers keep using the `label` prop.
- MUI `DialogTitle` is an `h2` and `Dialog` derives `aria-labelledby` from it; dialogs in pages use `DialogTitle`.
- MUI's default `:focus-visible` rings are not overridden by the theme.
- Icon-only controls in `AppShell` and `RouteMap` have accessible names.

Remaining follow-ups:

- `DataGrid` row activation is pointer-oriented; pages that need row navigation should keep an explicit link or button
  in a cell for keyboard users.
- Form controls and dialogs are page-level MUI primitives, so new shared wrappers need a repeat review when introduced.

## Accessibility testing (2026-12-16)

- `@logistics/ui-kit/testing` exports the shared axe helpers. `auditHtml(fragment, options)` wraps the fragment in a
  valid document shell (`lang="en"`, title and a `main` landmark), injects axe-core into jsdom and returns the axe
  `violations` array. Layout-dependent `color-contrast` is disabled by default because jsdom does not perform layout;
  callers can override `rules` in `options`.
- `auditElement(element, options)` renders a React tree with `renderToStaticMarkup` and audits the resulting HTML.
  Wrap MUI components in `ThemeProvider` and translated components in `I18nextProvider` before passing them in.
- `mountForA11y(element, { url })` creates a temporary jsdom document, installs jsdom globals, mounts with
  `createRoot` + `act`, and exposes `audit()` for the mounted document. `cleanup()` unmounts, restores the previous
  globals and closes the window.
- Automated axe tests use the `*.a11y.test.tsx` suffix: shared components (`components.a11y.test.tsx`,
  `routeMap.a11y.test.tsx`, `charts.a11y.test.tsx`) and the admin public auth pages
  (`apps/admin-web/src/pages/LoginPage.a11y.test.tsx`) assert an empty violations list.

## Loading placeholders (2026-12-09)

- `Page` accepts optional `loading` and `loadingHeight`. When loading, it keeps the real title/subtitle/actions and
  replaces `children` with a rounded skeleton, marking the region `aria-busy`.
- `DataTable` keeps its fixed card height on first load and renders skeleton header/rows when `loading` is true with
  an empty `rows` array. Refetches with existing rows keep the Data Grid overlay, so data is not replaced by skeletons.
  `loadingRows` controls the skeleton row count.
- `MetricCard` already kept its label visible; it now also replaces its hint with a smaller skeleton while loading.
- All props are optional, so existing callers keep working without changes.

Remaining: pages that want the full-page skeleton need to pass `loading` to `Page`; the business pages are intentionally
left untouched in this pass.

## Keyboard navigation (2026-12-09)

- `AppShell` accepts optional `skipToContentLabel`. When provided it renders a focus-only skip link targeting
  `#main-content`, and the main landmark is programmatically focusable (`tabIndex={-1}`). Navigation items remain
  regular `ListItemButton`s, so Tab/Enter/Space work without custom key handling. The admin shell passes the localized
  label; the customer shell can adopt it when it wires the same prop.
- `DataTable` handles Enter/Space on a focused cell and calls `onRowClick` unless the event target is an interactive
  control (button, link, input, contenteditable or an ARIA control). Arrow navigation and cell focus come from the
  Data Grid. Mouse behavior is unchanged.
- `createAppTheme` adds a visible 2px `Mui-focusVisible` outline for `ButtonBase` descendants (buttons, list items,
  menu items and their shared handlers).
- MUI `Dialog`, `Menu` and `Button` already provide focus trapping, Esc close, arrow navigation and Enter/Space
  activation; the audit confirms the theme does not disable those styles.

Remaining: Data Grid rows themselves are not a Tab stop; keyboard users move between cells and activate with
Enter/Space as above. Browser-level keyboard regression tests are not wired in because the repository avoids UI test
dependencies. The customer portal still needs to pass `skipToContentLabel` to get the skip link.

## Responsive audit (390px, 2026-12-09)

Scope: `AppShell` drawer, `DataTable`, `Page` header, and the MUI forms/dialogs used by the apps.

Fixed in this pass:

- `Page` stacks title and actions below the `sm` breakpoint; the action slot is capped to the content width instead of
  forcing a horizontal row.
- `AppShell` uses tighter `xs` padding and top offset, and the mobile drawer is capped at `min(86vw, 236px)` so it
  cannot overflow a 390px viewport.
- `DataTable` fills the available width with `minWidth: 0`; the Data Grid keeps its own horizontal scroll rather than
  widening the page.

Verified and left unchanged:

- MUI dialogs keep viewport margins and pages use `fullWidth`/`maxWidth`; there is no shared dialog wrapper to adjust.
- Page forms use full-width `TextField` controls; labels and helper text wrap inside the available width.

Remaining follow-ups:

- Wide tables still rely on horizontal scrolling; a stacked card view for narrow screens is not implemented.
- The Data Grid footer density is fixed, so very narrow screens may still scroll the footer together with the table.
- Page-level forms/dialogs remain business-page responsibility; new shared wrappers need a repeat responsive review.
