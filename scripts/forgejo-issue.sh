#!/usr/bin/env sh
# Create an issue as the current clone's user.
# Usage: scripts/forgejo-issue.sh "<title>" <body-file> [label1,label2]
set -e
cd "$(git rev-parse --show-toplevel)"
exec nix develop -c python3 scripts/forgejo-issue.py "$@"
