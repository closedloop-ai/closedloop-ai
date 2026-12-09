#!/usr/bin/env bash
set -euo pipefail

DO_BUILD=0
KEEP=0
REUSE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --build) DO_BUILD=1 ;;
    --keep) KEEP=1 ;;
    --reuse)
      shift
      [ $# -gt 0 ] || { echo "--reuse needs a directory" >&2; exit 2; }
      REUSE="$1"
      KEEP=1
      ;;
    -h|--help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)"; then
  :
else
  REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
fi
DESKTOP_DIR="$REPO_ROOT/apps/desktop"
MAIN_JS="$DESKTOP_DIR/dist/main/index.js"
echo "==> repo root: $REPO_ROOT"
echo "    branch:    $(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '(not a git checkout)')"

if [ "$DO_BUILD" -eq 1 ]; then
  echo "==> building apps/desktop (this is slow)"
  pnpm -C "$DESKTOP_DIR" build
fi

if [ ! -f "$MAIN_JS" ]; then
  echo "error: $MAIN_JS not found -- run with --build first." >&2
  exit 1
fi

build_has() {
  grep -rql --exclude='*.map' -- "$1" "$2" 2>/dev/null
}

REDIRECT_GUARD_MARKER="skipped-user-data-redirected"
if ! build_has "$REDIRECT_GUARD_MARKER" "$DESKTOP_DIR/dist/main"; then
  echo "error: the built main process predates the profile-redirect guard (ISS-8955)." >&2
  echo "       $DESKTOP_DIR/dist/main has no '$REDIRECT_GUARD_MARKER'." >&2
  echo "       Launching it on an empty profile would MOVE YOUR REAL PROFILE into the" >&2
  echo "       throwaway directory. Refusing." >&2
  echo >&2
  echo "       Rebuild:  $0 --build" >&2
  exit 1
fi

if HEAD_SHA="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null)"; then
  if ! build_has "$HEAD_SHA" "$DESKTOP_DIR/dist/main"; then
    BUILT_SHA="$(grep -rhoE --exclude='*.map' 'BUILD_COMMIT_HASH ?= ?"[0-9a-f]{40}"' "$DESKTOP_DIR/dist/main" | grep -oE '[0-9a-f]{40}' | head -1 || true)"
    echo "error: $DESKTOP_DIR/dist was not built from the checked-out commit." >&2
    echo "       HEAD:  $HEAD_SHA" >&2
    echo "       built: ${BUILT_SHA:-unknown}" >&2
    echo "       Whatever you walk would be that other build's onboarding." >&2
    echo >&2
    echo "       Rebuild:  $0 --build" >&2
    exit 1
  fi
else
  echo "warning: not a git checkout -- cannot check dist/ against HEAD." >&2
fi

HARNESS_HOME_KEYS="
CLAUDE_HOME
CLAUDE_DESKTOP_SESSIONS_HOME
CODEX_HOME
CURSOR_HOME
COPILOT_HOME
COPILOT_VSCODE_STORAGE_DIR
OPENCODE_DATA_DIR
OPENCODE_CONFIG_DIR
GROK_HOME
"

HARNESS_HOMES="$(mktemp -d -t cl-onboarding-homes-XXXXXX)"
PROFILE=""
cleanup() {
  rm -rf "$HARNESS_HOMES"
  if [ "$KEEP" -eq 0 ] && [ -n "$PROFILE" ]; then
    echo
    echo "==> removing $PROFILE"
    rm -rf "$PROFILE"
  fi
}
trap cleanup EXIT

for key in $HARNESS_HOME_KEYS; do
  mkdir -p "$HARNESS_HOMES/$key"
  export "$key=$HARNESS_HOMES/$key"
done
echo "==> collector homes pinned under: $HARNESS_HOMES"

PROFILE_MARKER=".cl-onboarding-profile"

if [ -n "$REUSE" ]; then
  PROFILE="$REUSE"
  [ -d "$PROFILE" ] || { echo "error: no such profile: $PROFILE" >&2; exit 1; }
  if [ ! -f "$PROFILE/$PROFILE_MARKER" ]; then
    echo "error: $PROFILE has no $PROFILE_MARKER, so this script did not create it." >&2
    echo "       --reuse only relaunches a profile left behind by --keep. Pointing it" >&2
    echo "       at your installed profile would spend its real first-run state." >&2
    echo "       Refusing." >&2
    exit 1
  fi
  echo "==> reusing profile: $PROFILE"
  echo "    (a returning install -- the guided run resumes where the last walk left it, and stays closed if that walk finished)"
else
  PROFILE="$(mktemp -d -t cl-onboarding-XXXXXX)"
  printf 'created by apps/desktop/scripts/onboarding-profile.sh\n' > "$PROFILE/$PROFILE_MARKER"
  echo "==> fresh profile: $PROFILE"
fi

if [ "$KEEP" -eq 1 ]; then
  echo "==> profile kept on exit. Re-enter it with:"
  echo "    $0 --reuse $PROFILE"
fi

ELECTRON_BIN="$DESKTOP_DIR/node_modules/.bin/electron"
if [ ! -x "$ELECTRON_BIN" ]; then
  echo "error: $ELECTRON_BIN not found -- run pnpm install." >&2
  exit 1
fi

EPHEMERAL_PORTS_ARG="--e2e-ephemeral-loopback-ports"

BOOT_MARKER="profile=redirected"
MAIN_LOG="$PROFILE/logs/main.log"

boot_count() {
  [ -f "$MAIN_LOG" ] || { echo 0; return 0; }
  grep -c -- "$BOOT_MARKER" "$MAIN_LOG" || true
}

BOOTS_BEFORE="$(boot_count)"

echo "==> launching"
echo "    $ELECTRON_BIN $MAIN_JS --user-data-dir=$PROFILE $EPHEMERAL_PORTS_ARG"
LAUNCH_RC=0
CLOSEDLOOP_DISABLE_AUTO_UPDATE=1 \
  "$ELECTRON_BIN" "$MAIN_JS" --user-data-dir="$PROFILE" "$EPHEMERAL_PORTS_ARG" || LAUNCH_RC=$?

if [ "$LAUNCH_RC" -ne 0 ]; then
  echo >&2
  echo "error: the app exited $LAUNCH_RC -- the walk did not finish cleanly." >&2
  exit "$LAUNCH_RC"
fi

BOOTS_AFTER="$(boot_count)"
if [ "$BOOTS_AFTER" -le "$BOOTS_BEFORE" ]; then
  echo >&2
  echo "WARNING: no new '$BOOT_MARKER' boot line in $MAIN_LOG." >&2
  echo "         Electron did NOT boot against this profile. Whatever you just saw" >&2
  echo "         was your REAL profile. Do not trust it." >&2
  exit 1
fi
