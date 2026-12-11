import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";

const INDEX_MIGRATION =
  "20261119231500_iss14516_allocations_org_fresh_as_of_index";

const LINE_COMMENT_G = /--[^\n]*/g;
const WHITESPACE_G = /\s+/g;
const TRANSACTION_CONTROL_RE =
  /\b(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i;
const ANY_CREATE_INDEX_G = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi;
const CREATE_INDEX_G =
  /CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"\s*\(([^)]*)\)/gi;
const DROP_INDEX_RE = /\bDROP\s+INDEX\b/i;

const INDEX_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "prisma",
    "migrations",
    INDEX_MIGRATION,
    "migration.sql"
  ),
  "utf8"
)
  .replace(LINE_COMMENT_G, " ")
  .replace(WHITESPACE_G, " ")
  .trim();

describe(`${INDEX_MIGRATION} (index)`, () => {
  const parsed = [...INDEX_SQL.matchAll(CREATE_INDEX_G)].map((match) => ({
    unique: Boolean(match[1]),
    concurrent: Boolean(match[2]),
    ifNotExists: Boolean(match[3]),
    name: match[4],
    table: match[5],
    keys: match[6].replace(WHITESPACE_G, " ").trim(),
  }));

  it("builds exactly one index", () => {
    expect(parsed).toHaveLength(1);
    expect(INDEX_SQL.match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(1);
  });

  it("puts the three equality columns ahead of the sort column, in that order", () => {
    expect(parsed[0]).toMatchObject({
      name: "agent_session_allocations_org_fresh_as_of_idx",
      table: "agent_session_allocations",
      keys: `"organization_id", "contract_version", "policy_version", "as_of"`,
    });
  });

  it("is a non-unique CONCURRENTLY build with no IF NOT EXISTS, outside any transaction", () => {
    expect(parsed[0]).toMatchObject({
      unique: false,
      concurrent: true,
      ifNotExists: false,
    });
    expect(TRANSACTION_CONTROL_RE.test(INDEX_SQL)).toBe(false);
  });

  it("leaves the ISS-13133 index in place, so reverting this one rebuilds nothing", () => {
    expect(DROP_INDEX_RE.test(INDEX_SQL)).toBe(false);
  });

  it("is skipped on preview schemas like every perf-only concurrent index", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      INDEX_MIGRATION
    );
  });
});
