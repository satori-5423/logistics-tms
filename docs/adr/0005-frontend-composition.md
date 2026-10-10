# ADR 0005: Frontend composition without shared route tables

Status: accepted, 2026-12-09

## Context

Several UI agents work on the same applications. A single shared router file or a single locale catalog would serialise
their work and create constant merge conflicts.

## Decision

- Two applications: `apps/admin-web` (internal console) and `apps/customer-web` (customer portal).
- Shared packages: `ui-kit` (MUI theme, shell, common components), `i18n` (kernel + shared bundles), `api-client`.
- Feature code lives under `features/<name>/` and exports its routes; routes are auto-discovered with
  `import.meta.glob`. There is no shared route table to edit.
- Locale catalogs live next to the feature (`features/<name>/i18n/{en,zh-CN,ja}.json`). `packages/i18n` merges them at
  startup and CI verifies key parity.

## Consequences

- Adding a feature touches only that feature's directory.
- The shell (`main.tsx`, `router.tsx`, `auth.tsx`) is owned by the UI kit agent, not by feature agents.
- The MUI theme is the single place for Material Design tokens.
