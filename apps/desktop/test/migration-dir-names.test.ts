import assert from "node:assert/strict";
import { test } from "vitest";
import {
  compareMigrationDirNames,
  findMigrationDirNameViolations,
  lastContiguousMigrationDirName,
  migrationSortKey,
} from "../scripts/migration-order.mjs";

const HISTORY = ["0001_init", lastContiguousMigrationDirName] as const;

const FIRST_NEW_DIR = "20260916231500_iss10416_first_pr";
const SECOND_NEW_DIR = "20260916231742_iss10416_second_pr";

const NEEDS_TIMESTAMP_RE = /must be named <YYYYMMDDHHMMSS>_<snake_case>/;
const NON_DIGIT_RE = /\D/g;
const OUT_OF_ORDER_RE = /must sort after/;

test("a timestamped directory after the boundary is accepted", () => {
  assert.deepEqual(
    findMigrationDirNameViolations([...HISTORY, FIRST_NEW_DIR]),
    []
  );
});

test("two same-base PRs claim different slots, so neither is renumbered", () => {
  assert.deepEqual(
    findMigrationDirNameViolations([...HISTORY, FIRST_NEW_DIR, SECOND_NEW_DIR]),
    []
  );
});

test("the colliding four-digit pair those two PRs used to produce is rejected", () => {
  const violations = findMigrationDirNameViolations([
    ...HISTORY,
    "0095_iss10416_first_pr",
    "0095_iss10416_second_pr",
  ]);

  assert.equal(violations.length, 2);
  for (const violation of violations) {
    assert.match(violation, NEEDS_TIMESTAMP_RE);
  }
});

test("a four-digit directory added after the boundary is rejected", () => {
  assert.deepEqual(
    findMigrationDirNameViolations([...HISTORY, "0095_iss10416_example"])
      .length,
    1
  );
});

test("a 14-digit prefix that is not a real UTC instant is rejected", () => {
  for (const impossible of [
    "20261301000000_month_thirteen",
    "20260230000000_february_thirtieth",
    "20260916240000_hour_twenty_four",
    "20260916235960_second_sixty",
  ]) {
    assert.equal(
      findMigrationDirNameViolations([...HISTORY, impossible]).length,
      1,
      `${impossible} sorts wherever its digits fall and must not be accepted`
    );
  }
});

test("a future prefix is rejected even though it is a real instant", () => {
  for (const mistyped of [
    "29260916120000_fat_fingered_era",
    "20360916120000_fat_fingered_decade",
    "20250916120000_before_the_scheme",
  ]) {
    const year = mistyped.slice(0, 4);
    assert.equal(
      new Date(`${year}-09-16T12:00:00.000Z`).toISOString().slice(0, 4),
      year,
      `${mistyped} must be a real instant, or this case proves nothing`
    );
    assert.equal(
      findMigrationDirNameViolations([...HISTORY, mistyped]).length,
      1,
      `${mistyped} is calendar-valid but not a legal mint`
    );
  }
});

test("a prefix minted just now is accepted", () => {
  const justNow = new Date(Date.now() - 1000)
    .toISOString()
    .replace(NON_DIGIT_RE, "")
    .slice(0, 14);
  assert.deepEqual(
    findMigrationDirNameViolations([...HISTORY, `${justNow}_minted_now`]),
    []
  );
});

test("the committed history's two naming exceptions still pass", () => {
  assert.deepEqual(
    findMigrationDirNameViolations([
      "0001_init",
      "0011_clear_default_branch_pr_poison",
      "0011_session_activity_segments",
      "20260619220000_add_genai_prices_pricing_source",
      lastContiguousMigrationDirName,
    ]),
    []
  );
});

test("the boundary directory itself is historical, the next one is not", () => {
  assert.deepEqual(findMigrationDirNameViolations([...HISTORY]), []);
  assert.equal(
    findMigrationDirNameViolations([
      ...HISTORY,
      `${lastContiguousMigrationDirName}_suffix`,
    ]).length,
    1
  );
});

test("two directories resolving to one sort key are rejected", () => {
  assert.match(
    findMigrationDirNameViolations([
      "0004_add_genai_prices_pricing_source",
      "20260619220000_add_genai_prices_pricing_source",
    ])[0] ?? "",
    OUT_OF_ORDER_RE
  );
});

test("a timestamped directory sorts after every committed name", () => {
  const boundaryKey = migrationSortKey(lastContiguousMigrationDirName);
  for (const timestamped of [
    "10000101000000_floor",
    "99991231235959_ceiling",
  ]) {
    assert.ok(boundaryKey < migrationSortKey(timestamped));
    assert.ok(
      compareMigrationDirNames(lastContiguousMigrationDirName, timestamped) < 0
    );
  }
});

test("a name sorting inside the committed history must be a 000N name", () => {
  const intruder = "00001_not_four_digits";
  assert.deepEqual(findMigrationDirNameViolations([...HISTORY, intruder]), [
    `Migration directory ${intruder} sorts within the committed 000N history but is not one of its names`,
  ]);
});

test("any 000N-shaped name at or below the boundary passes", () => {
  assert.deepEqual(
    findMigrationDirNameViolations([...HISTORY, "0050_bogus"]),
    []
  );
});
