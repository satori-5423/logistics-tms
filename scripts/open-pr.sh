#!/usr/bin/env sh
# Open a pull request from the current branch into main.
# Usage: scripts/open-pr.sh "<ascii title>" <body-file>
set -e
login=$(git config user.name)
token=$(grep "^${login}_TOKEN=" "$HOME/.config/logistics-agents/credentials.env" | cut -d= -f2)
head=$(git rev-parse --abbrev-ref HEAD)
title="$1"
body_file="${2:-}"
if [ -z "$head" ] || [ "$head" = "main" ]; then
  echo "refusing to open a PR from main" >&2
  exit 1
fi
if [ -n "$body_file" ] && [ -f "$body_file" ]; then
  payload=$(python3 -c 'import json,sys; print(json.dumps({"head":sys.argv[1],"base":"main","title":sys.argv[2],"body":open(sys.argv[3]).read()}))' "$head" "$title" "$body_file")
else
  payload=$(python3 -c 'import json,sys; print(json.dumps({"head":sys.argv[1],"base":"main","title":sys.argv[2],"body":""}))' "$head" "$title")
fi
curl -s -X POST -H "Authorization: token $token" -H "Content-Type: application/json" \
  -d "$payload" "http://127.0.0.1:8420/api/v1/repos/logistics/logistics-tms/pulls"
