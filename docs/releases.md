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

Every tag is followed by a code-blind experience audit:

- account: `logistics-agent-ux`;
- scope: the running admin console and customer portal at the tagged commit;
- personas: admin, staff, warehouse, finance, `customer1`, self-registered
  customer;
- languages: English, Simplified Chinese, Japanese;
- viewports: wide and narrow;
- output: one issue per user-visible problem, English title, Chinese body,
  with persona, page, language, steps, expected and actual;
- the architect triages those issues before the next tag.

The audit is a release gate, not a nice-to-have: a tag with unfixed findings is
still valid, but the findings must be triaged and either scheduled or closed
before the next version is cut.
