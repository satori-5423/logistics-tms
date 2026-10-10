# ADR 0001: Modular monolith with per-module ownership

Status: accepted, 2026-12-09

## Context

The project is developed by many agents in parallel. The main risk is not raw performance but coordination: two agents
editing the same code, or a module reaching into another module's internals to unblock itself. A distributed system
would add operational overhead without solving that risk.

## Decision

Build one API process and one worker, composed at startup from modules under `modules/`. Each module:

- owns exactly one Postgres schema and its migrations,
- exposes behaviour through ports and events declared in `contracts/`,
- is implemented by exactly one agent account, enforced by `.opencode/agents/*.md` edit rules and
  `scripts/check-boundaries.mjs`.

The architect owns `contracts/`, `modules/platform`, `apps/api`, `apps/worker`, CI and docs.

## Consequences

- Local development and CI remain cheap: one database, one build, one process to run.
- Boundaries must be enforced by tooling, because a monolith physically allows violations.
- Cross-module synchronous flows need an explicit port, which is healthy but adds a small amount of ceremony.
- A module can be extracted into its own service later if needed, because it never imports another module.
