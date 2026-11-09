# Releases

## Version numbers

- `v0.x.y` while the core product is still incomplete. Breaking changes are
  allowed between minor versions.
- `v1.0.0` when the operational core works end to end: orders to delivery,
  stock, transport, tracking and POD, billing statements and invoices, the
  admin console, the customer portal, three languages, an end-to-end test
  suite and a clean security audit.
- Integrations (M5) and scale/compliance work (M6) may ship after `v1.0.0`
  unless an issue explicitly blocks the release.

## Cadence

- Cut a minor version (`v0.(x+1).0`) every one to two weeks, or as soon as a
  coherent batch of user-visible work is green. Do not batch everything for
  `v1.0.0`.
- Cut a patch version (`v0.x.y`) for experience-audit fixes, regressions and
  small follow-ups between minors.
- `v1.0.0` is a quality gate, not a deadline: it is cut when the criteria above
  are met, not by holding back intermediate releases.
- Development continues on `main` while the experience audit of the latest tag
  is running. A running audit never blocks new work.

## Tagging

1. `main` is clean and its CI run is green.
2. `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check` is green on the commit being tagged.
3. Tag from that commit with an annotated tag:

   ```sh
   git tag -a v0.1.0 -m "v0.1.0: short scope summary"
   git push origin v0.1.0
   ```

4. Do not move or delete a published tag. Fix forward with the next version.

## Experience pass after every tag

Every tag is followed by a code-blind experience audit, run concurrently with
normal development:

- account: `logistics-agent-ux`;
- scope: the running admin console and customer portal at the tagged commit;
- personas: admin, staff, warehouse, finance, `customer1`, self-registered
  customer;
- languages: English, Simplified Chinese, Japanese;
- viewports: wide and narrow;
- output: one issue per user-visible problem, English title, Chinese body,
  with persona, page, language, steps, expected and actual;
- the architect triages findings as they arrive, without waiting for the audit
  to finish;
- fixes land on `main` and ship in the next patch or minor release.

The audit is a release gate for the *next* tag, not a brake on current work:
development keeps merging while it runs. Before the next version is cut, every
finding must be triaged and either fixed or explicitly scheduled.

## Experience passes between tags

Tags are not the only trigger. The architect may start a focused audit whenever
a coherent batch of user-visible work lands, a risky flow changes, or more than
about a week has passed since the last pass. Focused audits follow the same
rules as the post-tag audit, but may cover only the changed flows and one or two
personas. They also run in parallel with development.
