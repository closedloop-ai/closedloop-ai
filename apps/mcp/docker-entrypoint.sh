#!/bin/sh
set -eu

NON_HEAP_RESERVE_MIB=512
MIN_HEAP_MIB=256
MAX_PLAUSIBLE_LIMIT_MIB=262144

CGROUP_ROOT="${CGROUP_ROOT:-/sys/fs/cgroup}"

read_cgroup_limit_bytes() {
  if [ -r "$CGROUP_ROOT/memory.max" ]; then
    cat "$CGROUP_ROOT/memory.max"
  elif [ -r "$CGROUP_ROOT/memory/memory.limit_in_bytes" ]; then
    cat "$CGROUP_ROOT/memory/memory.limit_in_bytes"
  fi
}

if [ -z "${NODE_OPTIONS:-}" ]; then
  limit_bytes="$(read_cgroup_limit_bytes || true)"

  case "${limit_bytes:-}" in
    '' | *[!0-9]*)
      ;;
    *)
      limit_mib=$((limit_bytes / 1024 / 1024))
      heap_mib=$((limit_mib - NON_HEAP_RESERVE_MIB))
      if [ "$limit_mib" -le "$MAX_PLAUSIBLE_LIMIT_MIB" ] &&
        [ "$heap_mib" -ge "$MIN_HEAP_MIB" ]; then
        NODE_OPTIONS="--max-old-space-size=${heap_mib}"
        export NODE_OPTIONS
        echo "[entrypoint] container limit ${limit_mib} MiB -> ${NODE_OPTIONS}"
      fi
      ;;
  esac
fi

exec "$@"
