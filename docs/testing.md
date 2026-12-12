# Testing

## Fast gate

`TMPDIR=/var/tmp/nix-shell nix develop -c npm run check` runs typecheck, module boundaries, i18n parity,
the ASCII check and the Vitest suite. It is the gate for every pull request.

## Accessibility tests

Vitest runs axe-core accessibility audits against rendered SSR markup and
jsdom-mounted auth forms. The shared helper lives at `@logistics/ui-kit/testing`
(`auditHtml`, `auditElement`, `mountForA11y`) and disables only layout-dependent
`color-contrast` rules by default. Add `*.a11y.test.tsx` coverage for new
shared components and public/auth pages; the tests run as part of `npm test`
and CI.

## Browser end-to-end tests

`e2e/` contains Playwright smoke tests for the seeded development stack:

- admin: sign-in, orders, waybills, reporting page, permission-filtered nav;
- customer portal: order detail with POD section, tracking keeps the shell;
- anonymous public tracking.

Run them locally:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:migrate
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:seed
# start dev:api, dev:admin and dev:customer in another terminal
TMPDIR=/var/tmp/nix-shell nix develop -c npm run test:e2e
```

Playwright and its browsers come from `flake.nix`; do not install them into the
system. The dev shell raises the login rate limits so repeated browser runs do
not throttle each other. CI and production keep the secure defaults.

The `e2e` Forgejo workflow is manual (`workflow_dispatch`). It runs the same
tests in the Playwright container against a seeded Postgres service.
