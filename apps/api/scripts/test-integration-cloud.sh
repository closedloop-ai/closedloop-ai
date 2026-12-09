#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
for dir in . apps/api packages/database; do
  for file in .env .env.local .env.test .env.test.local; do
    if [[ -e "${dir}/${file}" || -L "${dir}/${file}" ]]; then
      echo "Native API integration requires a clean checkout without ${dir}/${file}." >&2
      exit 1
    fi
  done
done
lane_env=("PATH=${PATH}" CI=true)
for key in HOME USER LOGNAME TMPDIR LANG LC_ALL LC_CTYPE TZ PNPM_HOME COREPACK_HOME XDG_CACHE_HOME NODE_EXTRA_CA_CERTS SSL_CERT_FILE; do
  if [[ -n "${!key:-}" ]]; then
    lane_env+=("${key}=${!key}")
  fi
done
read -r -d '' lane_script <<'TEST_LANE' || true
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "${PGPORT}" -d postgres \
  -c "CREATE ROLE testuser LOGIN SUPERUSER PASSWORD 'testpass'" \
  -c "CREATE DATABASE testdb OWNER testuser"

export DATABASE_URL="postgresql://testuser:testpass@localhost:${PGPORT}/testdb"
export MIGRATE_DATABASE_URL="$DATABASE_URL"
unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
pnpm --dir packages/database prisma generate
pnpm --dir packages/database prisma migrate deploy

report_dir="$(mktemp -d)"
trap 'rm -f "$report_dir/api-integration-summary.json"; rmdir "$report_dir"' EXIT
export NODE_ENV=test DD_TEST_SESSION_NAME=symphony-api-integration DD_LOGS_DISABLED=1
export AWS_REGION='' AWS_EXECUTION_ENV=''
export API_INTEGRATION_JSON_SUMMARY="$report_dir/api-integration-summary.json"
pnpm --filter=api test:integration
node --import tsx/esm scripts/ci/api-integration-verdict.ts "$API_INTEGRATION_JSON_SUMMARY"
TEST_LANE
env -i "${lane_env[@]}" pg_virtualenv -t -v 16 -c '--encoding=UTF8' bash -euo pipefail -c "$lane_script" </dev/null
