# Testing

## Fast gate

`nix develop -c npm run check` runs typecheck, module boundaries, i18n parity,
the ASCII check and the Vitest suite. It is the gate for every pull request.

## Browser end-to-end tests

`e2e/` contains Playwright smoke tests for the seeded development stack:

- admin: sign-in, orders, waybills, reporting page, permission-filtered nav;
- customer portal: order detail with POD section, tracking keeps the shell;
- anonymous public tracking.

Run them locally:

```sh
nix develop -c npm run db:migrate
nix develop -c npm run db:seed
# start dev:api, dev:admin and dev:customer in another terminal
nix develop -c npm run test:e2e
```

Playwright and its browsers come from `flake.nix`; do not install them into the
system. The dev shell raises the login rate limits so repeated browser runs do
not throttle each other. CI and production keep the secure defaults.

The `e2e` Forgejo workflow is manual (`workflow_dispatch`). It runs the same
tests in the Playwright container against a seeded Postgres service.
