# Agent instructions

This repository is developed by several single-module agents under one architect. Read `docs/workflow.md` first.

Hard rules:

- Edit only inside your module's owned paths. You may read everything, but never edit another module, `contracts/`,
  `modules/platform/`, `apps/api/`, `apps/worker/`, `docs/`, `scripts/` or root config.
- Never merge or push to `main`. Push a feature branch and open a pull request.
- Code, comments and commit messages are ASCII English. PR and issue descriptions are Chinese.
- One PR does one thing. `npm run check` must be green. Include tests and migrations when relevant.
- If another module blocks you, open an issue for that module and link `blocked by #N`; do not patch it.

Local toolchain: if `/usr/bin/node` is broken on this machine, run Node commands through the transient nix shell:

```sh
nix shell nixpkgs#nodejs_24 -c npm run check
```

Do not install packages into the system or the nix profile; use `nix shell` only.

Tools:

- `scripts/forgejo.sh <api-path>`: authenticated GET against the Forgejo API (`/repos/logistics/logistics-tms/...`).
- `scripts/open-pr.sh "<ascii title>" <body-file>`: open the current branch as a PR into `main`.

The architect reviews every PR and merges with squash. Follow the review codes in `docs/workflow.md`.
