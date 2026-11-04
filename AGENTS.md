# Agent instructions

This repository is developed by several single-module agents under one architect. Read `docs/workflow.md` first.

Hard rules:

- Edit only inside your module's owned paths. You may read everything, but never edit another module, `contracts/`,
  `modules/platform/`, `apps/api/`, `apps/worker/`, `docs/`, `scripts/` or root config.
- Module agents never merge or push to `main`: push a feature branch and open a pull request. Only
  `logistics-architect` reviews and squash-merges, and may push shared/contract fixes to `main` after a green check.
- Code, comments and commit messages are ASCII English. PR and issue descriptions are Chinese.
- One PR does one thing. `npm run check` must be green. Include tests and migrations when relevant.
- If another module blocks you, open an issue for that module and link `blocked by #N`; do not patch it.
- Never use the `question` tool or otherwise wait for an interactive choice. If a decision is needed, write a comment
  on the relevant issue with the options and your recommendation, then end the turn; the architect answers there.

## Toolchain

All tools come from `flake.nix`. Never use the host's node/npm, and never install tools into the system or the nix
profile. Run project commands inside the declared dev shell:

```sh
TMPDIR=/var/tmp/nix-shell nix develop -c npm run check
TMPDIR=/var/tmp/nix-shell nix develop -c npm run db:migrate
TMPDIR=/var/tmp/nix-shell nix develop -c npm test
```

If the dev shell is not materialised yet, the first `nix develop` downloads it; afterwards it is cached and fast.

Tools:

- `/home/satori/.config/logistics-agents/bin/forgejo.sh <api-path>`: authenticated GET against the Forgejo API (`/repos/logistics/logistics-tms/...`).
- `/home/satori/.config/logistics-agents/bin/open-pr.sh "<ascii title>" <body-file>`: open the current branch as a PR into `main`.

The architect reviews every PR and merges with squash. Follow the review codes in `docs/workflow.md`.
