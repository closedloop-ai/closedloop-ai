// @ts-check

export const legacyMigrationSortKeys = new Map([
  ["0011_session_activity_segments", "0011_session_activity_segments"],
  [
    "20260619220000_add_genai_prices_pricing_source",
    "0004_add_genai_prices_pricing_source",
  ],
  ["0011_session_activity_segments", "0012_session_activity_segments"],
]);

export const lastContiguousMigrationDirName =
  "0094_iss8617_session_outbox_engine_state";

const CONTIGUOUS_MIGRATION_DIR_RE = /^\d{4}_[a-z0-9][a-z0-9_]*$/;

const TIMESTAMP_MIGRATION_DIR_RE = /^(\d{14})_[a-z0-9][a-z0-9_]*$/;

const TIMESTAMP_PARTS_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/;

const MIN_MIGRATION_YEAR = 2026;

const MAX_MINT_SKEW_MS = 24 * 60 * 60 * 1000;

/**
 * @param {string} left
 * @param {string} right
 */
export function compareMigrationDirNames(left, right) {
  const leftKey = migrationSortKey(left);
  const rightKey = migrationSortKey(right);
  return leftKey.localeCompare(rightKey) || left.localeCompare(right);
}

/**
 * @param {string} name
 */
export function migrationSortKey(name) {
  return legacyMigrationSortKeys.get(name) ?? name;
}

/**
 * Whether a 14-digit prefix is a real UTC instant that has already happened.
 *
 * Round-tripped through `Date` rather than range-checked field by field: that
 * rejects month 13, day 32, February 30, hour 24 and second 60 in one step, and
 * a bare digit count would accept every one of them as a migration sorting
 * wherever its digits happen to fall.
 *
 * THE FUTURE BOUND IS THE CLOCK, NOT A YEAR BAND. A future prefix is the one
 * typo nothing downstream catches: it sorts above everything, so it merges, and
 * once a commit reachable from `green` touches it the directory can never be
 * renamed (ISS-12720) — from then on every correctly minted migration sorts
 * BELOW the tip and `findOutOfOrderMigrations` reports each one as backdated
 * with no legal remedy. A year ceiling only narrows the window a
 * typo can land in: `2926` is caught by a band, `2036` is the same single
 * keystroke and is not. `now` catches both, and every other future typo.
 *
 * Bounding by `now` is safe against the committed set precisely because `now`
 * only moves forward: a prefix that passed once keeps passing forever, so this
 * can never redden a directory that is already immutable. {@link
 * MAX_MINT_SKEW_MS} is the allowance for the mint clock and the reading clock
 * being different machines.
 *
 * @param {string} prefix
 */
function isUtcTimestampPrefix(prefix) {
  const parts = TIMESTAMP_PARTS_RE.exec(prefix);
  if (parts === null) {
    return false;
  }
  if (Number(parts[1]) < MIN_MIGRATION_YEAR) {
    return false;
  }
  const iso = `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6]}.000Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso) {
    return false;
  }
  return parsed.getTime() <= Date.now() + MAX_MINT_SKEW_MS;
}

/**
 * @param {string} name
 */
function isTimestampMigrationDirName(name) {
  const match = TIMESTAMP_MIGRATION_DIR_RE.exec(name);
  return match !== null && isUtcTimestampPrefix(match[1] ?? "");
}

export function describeNewMigrationDirNameRule() {
  return (
    "run `date -u +%Y%m%d%H%M%S` and use its output as the prefix, e.g. " +
    "20260916231500_iss1234_add_widget_index. The contiguous 000N scheme ended " +
    `at ${lastContiguousMigrationDirName} (ISS-10416) because two PRs cut from ` +
    "the same base both pick the same next number and the second to merge " +
    "reddens the merge group. A directory is never renamed once a commit " +
    "reachable from `green` touches it (ISS-12720), which is why a prefix in " +
    "the FUTURE is refused too: it would sort above every later mint and " +
    "leave each one unfixably backdated."
  );
}

/**
 * Every naming or ordering violation in a set of desktop migration directory
 * names, as ready-to-print lines. Empty means the set is legal.
 *
 * Three rules, and the boundary decides which of the first two applies:
 *  1. at or before {@link lastContiguousMigrationDirName} a name is historical,
 *     so it keeps its `000N_` shape (or its {@link legacyMigrationSortKeys}
 *     entry) and is never re-checked for contiguity — the two committed `0011_`
 *     directories mean the history is not contiguous and cannot be made so;
 *  2. after the boundary a name must be `YYYYMMDDHHMMSS_snake_case`;
 *  3. sort keys strictly increase, so the applied set on an upgraded install
 *     stays a contiguous prefix of the bundle. Anything else is the runner's
 *     `HistoryGap` refusal.
 *
 * What this deliberately does NOT catch is a new migration BACKDATED behind the
 * branch it was cut from. That needs the base branch's directory list, which
 * only `scripts/lint/check-destructive-migrations.ts` has — its
 * `findOutOfOrderMigrations` sorts through this module's `migrationSortKey`.
 *
 * @param {readonly string[]} dirNames
 * @returns {string[]}
 */
export function findMigrationDirNameViolations(dirNames) {
  const sorted = [...dirNames].sort(compareMigrationDirNames);
  const boundaryKey = migrationSortKey(lastContiguousMigrationDirName);
  /** @type {string[]} */
  const violations = [];
  let previousName = "";
  let previousKey = "";
  for (const name of sorted) {
    const sortKey = migrationSortKey(name);
    if (previousName !== "" && sortKey <= previousKey) {
      violations.push(
        `Migration directory ${name} must sort after ${previousName}`
      );
    }
    previousName = name;
    previousKey = sortKey;

    if (sortKey <= boundaryKey) {
      if (
        !(
          legacyMigrationSortKeys.has(name) ||
          CONTIGUOUS_MIGRATION_DIR_RE.test(name)
        )
      ) {
        violations.push(
          `Migration directory ${name} sorts within the committed 000N history but is not one of its names`
        );
      }
      continue;
    }

    if (!isTimestampMigrationDirName(name)) {
      violations.push(
        `Migration directory ${name} must be named <YYYYMMDDHHMMSS>_<snake_case>: ${describeNewMigrationDirNameRule()}`
      );
    }
  }
  return violations;
}
