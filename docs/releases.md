# Releases

## Version scheme

- `v0.x.y` was used while the core product was incomplete (historical; breaking changes
  were allowed between minor versions).
- `v1.0.0` established the stable operational core: orders to delivery, stock, transport,
  tracking and POD, billing statements and invoices, the admin console, customer portal,
  driver PWA, three languages, end-to-end tests, security hardening and operations docs.
- After `v1.0.0`, `v1.x.0` is a minor release for a coherent batch of user-visible
  capabilities or an approved integration; `v1.x.y` is a patch release for bug fixes,
  experience-audit fixes, documentation and operational changes.
- Breaking contract changes still require a `type/contract` issue, a contract version bump
  and the architect's approval.
- The internal product entered maintenance mode at `v1.16.0`. Remaining blocked
  third-party integrations (OIDC/SSO, S3, SMS/email providers, maps/geocoding, payment,
  e-invoice, OCR, EDI/ERP/ELD, label/WMS hardware, BI/warehouse export, WeChat/DingTalk,
  OpenTelemetry) are deferred until provider decisions; see
  [maintenance.md](maintenance.md).

## Cadence

- Maintenance releases are cut as needed when a coherent batch of fixes or an approved
  integration is green; there is no fixed weekly or biweekly minor cadence in maintenance.
- Cut a patch version (`v1.x.y`) for regression fixes, security/dependency updates,
  experience-audit fixes and small documentation/operations changes.
- Cut a minor version (`v1.x.0`) when a user-visible feature or integration ships.
- Development continues on `main` while an experience audit of the latest tag is running.
  A running audit never blocks unrelated fixes.

## Tagging

1. `main` is clean and its Forgejo CI run is green.
2. `TMPDIR=/var/tmp/nix-shell nix develop -c npm run check` is green on the commit being tagged.
3. Tag from that commit with an annotated tag:

   ```sh
   git fetch origin
   git rebase origin/main
   git tag -a v1.16.1 -m "v1.16.1: short scope summary"
   git push origin v1.16.1
   ```

4. Rebuild and verify the Docker demo stack (`docker compose up -d --build`; admin
   `:18080`, customer `:18081`, driver `:18083`, API `:18082` `/health` return 200 and the
   `migrate` service exits 0).
5. Do not move or delete a published tag. Fix forward with the next version.

## Experience pass after every tag

Every user-visible tag is followed by a code-blind experience audit, run concurrently with
normal maintenance work:

- account: `logistics-agent-ux`;
- scope: the running admin console, customer portal and driver PWA at the tagged commit;
- personas: admin, staff, warehouse, finance, `customer`, self-registered customer, driver;
- languages: English, Simplified Chinese, Japanese;
- viewports: wide and narrow (down to 390px for mobile flows);
- output: findings recorded in the UX audit tracker (reuse `#811` for focused or
  incremental audits) with persona, page, language, steps, expected and actual;
- the architect triages findings as they arrive, without waiting for the audit to finish;
- fixes land on `main` and ship in the next patch or minor release.

The audit is a release gate for the *next* tag, not a brake on current work. Before the
next version is cut, every finding must be triaged and either fixed or explicitly
scheduled.

## Experience passes between tags

Tags are not the only trigger. The architect may start a focused audit whenever a coherent
batch of user-visible work lands, a risky flow changes, a UI regression is suspected, or
more than about a week has passed since the last pass. Focused audits follow the same rules
as the post-tag audit, but may cover only the changed flows and one or two personas. They
also run in parallel with maintenance fixes.
