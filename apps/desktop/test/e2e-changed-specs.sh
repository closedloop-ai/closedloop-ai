#!/usr/bin/env bash
set -euo pipefail
selected=""
for path in ${DESKTOP_SPEC_FILES:-}; do
  if [ "${EVENT_NAME:-}" = "merge_group" ]; then
    case "${path}" in
      apps/desktop/test/e2e/*/* | apps/desktop/test/e2e/*[!A-Za-z0-9._-]*) ;;
      apps/desktop/test/e2e/?*.spec.ts)
        if [ -f "${path}" ] && [ ! -L "${path}" ]; then
          selected="${selected:+${selected} }${path##*/}"
        fi
        ;;
    esac
    continue
  fi
  case "${path}" in
    apps/desktop/test/e2e/*/*) selected=""; break ;;
    apps/desktop/test/e2e/*[!A-Za-z0-9._-]*) selected=""; break ;;
    apps/desktop/test/e2e/?*.spec.ts)
      if [ ! -f "${path}" ] || [ -L "${path}" ]; then selected=""; break; fi
      selected="${selected:+${selected} }${path##*/}"
      ;;
    *) selected=""; break ;;
  esac
done
echo "desktop_e2e_changed_specs=${selected}" >> "$GITHUB_OUTPUT"
if [ -n "${selected}" ]; then
  echo "desktop-e2e: running the smoke subset plus the specs this change touched — ${selected}"
else
  echo "desktop-e2e: no narrowable changed-spec list — either nothing under apps/desktop/test/e2e/ changed, or something the subset cannot stand in for did (a helper, fixture, page object, playwright.config.ts, or a spec name outside [A-Za-z0-9._-]). The smoke tag below decides which of those two this is."
fi
