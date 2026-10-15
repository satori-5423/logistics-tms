#!/usr/bin/env sh
# Remove leftovers from cancelled or crashed Forgejo Actions jobs.
#
# The runner shares the host docker network with Forgejo, so a stale service
# container keeps the "postgres" alias alive and jobs can connect to the wrong
# database. Job containers are short lived; anything running for more than
# 15 minutes, or not running at all, is safe to drop.
set -u

now=$(date +%s)

for cid in $(docker ps -aq --filter name=FORGEJO-ACTIONS 2>/dev/null); do
  status=$(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null) || continue
  started=$(docker inspect -f '{{.State.StartedAt}}' "$cid" 2>/dev/null) || continue
  start_epoch=$(date -d "$started" +%s 2>/dev/null) || start_epoch=$now
  age=$((now - start_epoch))

  if [ "$status" != "running" ] || [ "$age" -gt 900 ]; then
    docker rm -f "$cid" >/dev/null 2>&1 && echo "removed $cid ($status, ${age}s)"
  fi
done

for net in $(docker network ls --filter name=WORKFLOW- --format '{{.Name}}' 2>/dev/null); do
  count=$(docker network inspect -f '{{len .Containers}}' "$net" 2>/dev/null) || continue
  if [ "$count" = "0" ]; then
    docker network rm "$net" >/dev/null 2>&1 && echo "removed network $net"
  fi
done
