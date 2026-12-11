import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LIST_QUERY_TEXT_COLLATION,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { describe, expect, it } from "vitest";

const MIGRATION_NAME = "20261021160000_iss12636_natural_text_collation";
const MIGRATION_SQL_PATH = join(
  import.meta.dirname,
  "..",
  "prisma",
  "migrations",
  MIGRATION_NAME,
  "migration.sql"
);

const LINE_COMMENT_G = /--[^\n]*/g;
const WHITESPACE_G = /\s+/g;
const CREATE_COLLATION =
  /CREATE\s+COLLATION\s+(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s*\(([^)]*)\)/i;
const CREATE_COLLATION_G = /CREATE\s+COLLATION/gi;
const ICU_PROVIDER = /provider\s*=\s*icu/i;
const NUMERIC_LOCALE = /locale\s*=\s*'en-u-kn-true'/i;
const DETERMINISTIC = /deterministic\s*=\s*true/i;

function normalizedSql(): string {
  return readFileSync(MIGRATION_SQL_PATH, "utf8")
    .replace(LINE_COMMENT_G, " ")
    .replace(WHITESPACE_G, " ")
    .trim();
}

describe(`${MIGRATION_NAME} (ISS-12636)`, () => {
  it("creates exactly one collation, named by the shared ruling", () => {
    const sql = normalizedSql();
    const match = CREATE_COLLATION.exec(sql);

    expect(match).not.toBeNull();
    expect(match?.[2]).toBe(
      LIST_QUERY_TEXT_COLLATION[ListQueryTextOrdering.Natural]
    );
    expect(sql.match(CREATE_COLLATION_G)).toHaveLength(1);
  });

  it("builds it on ICU with the numeric tailoring, deterministically", () => {
    const body = CREATE_COLLATION.exec(normalizedSql())?.[3] ?? "";

    expect(body).toMatch(ICU_PROVIDER);
    expect(body).toMatch(NUMERIC_LOCALE);
    expect(body).toMatch(DETERMINISTIC);
  });
});
