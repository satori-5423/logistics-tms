#!/usr/bin/env sh
# Minimal Forgejo API helper for agents.
# Usage: scripts/forgejo.sh /repos/logistics/logistics-tms/issues?assignee=...
# The token is resolved from the current clone's git identity, so no secret is
# ever stored in the repository.
set -e
login=$(git config user.name)
token=$(grep "^${login}_TOKEN=" "$HOME/.config/logistics-agents/credentials.env" | cut -d= -f2)
if [ -z "$token" ]; then
  echo "no token for $login" >&2
  exit 1
fi
curl -s -H "Authorization: token $token" "http://127.0.0.1:8420/api/v1$1"
