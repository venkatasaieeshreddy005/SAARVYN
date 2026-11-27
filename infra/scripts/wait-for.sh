#!/usr/bin/env bash
# wait-for.sh host:port [timeout]
HOSTPORT="$1"; TIMEOUT="${2:-60}"
for i in $(seq "$TIMEOUT"); do
  (echo > "/dev/tcp/${HOSTPORT%:*}/${HOSTPORT#*:}") >/dev/null 2>&1 && exit 0
  sleep 1
done
echo "timeout waiting for $HOSTPORT" >&2; exit 1
