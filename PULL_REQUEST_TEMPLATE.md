## Related issue

Closes #

## Scope

<!-- List the directories and main files changed -->

## Contract impact

<!-- Did you change contracts/, ports or events? Write "none" if not -->

## Test evidence

<!-- Commands run, tests executed, key output -->

## Risks and rollback

<!-- Migrations, compatibility, anything the architect should check carefully -->

## Definition of done

- [ ] All changed paths belong to this module (contracts/ changes approved in advance)
- [ ] Contract changes are backward compatible or versioned
- [ ] New behaviour has unit tests; new HTTP/database paths have integration tests
- [ ] `nix develop -c npm run check` is green
- [ ] Migrations only touch this module's schema
- [ ] Module documentation (English) updated
- [ ] No unlinked TODO, no secrets, no hand-edited generated files
