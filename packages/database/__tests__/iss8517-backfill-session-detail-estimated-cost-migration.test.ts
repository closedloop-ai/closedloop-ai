import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const MIGRATION =
  "20260903140000_iss8517_backfill_session_detail_estimated_cost";

const WHITESPACE_G = /\s+/g;
const ROW_DESTRUCTION_RE = /\b(DELETE|TRUNCATE|INSERT)\b/i;
const SCHEMA_CHANGE_RE = /\b(ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE)\b/i;
const GROUP_BY_RE = /\bGROUP\s+BY\b/i;
const SUM_CALL_RE = /\bsum\s*\(/i;

const SET_CLAUSE_G = /SET\s+(.+?)\s+FROM\s/g;

const ARM_1_STATEMENT =
  "WITH candidates AS MATERIALIZED ( " +
  'SELECT s."artifact_id", r."estimated_cost" AS repaired_cost ' +
  'FROM "session_detail" AS s ' +
  'JOIN "agent_session_usage_rollups" AS r ' +
  'ON r."artifact_id" = s."artifact_id" ' +
  'WHERE r."estimated_cost" > 0 ' +
  'AND (s."estimated_cost" IS NULL OR s."estimated_cost" = 0) ' +
  'AND s."estimated_cost" IS DISTINCT FROM r."estimated_cost" ' +
  "LIMIT max_inline_rows + 1 " +
  "), repaired AS ( " +
  'UPDATE "session_detail" AS s ' +
  'SET "estimated_cost" = c."repaired_cost" ' +
  "FROM candidates AS c " +
  'WHERE s."artifact_id" = c."artifact_id" ' +
  'AND (s."estimated_cost" IS NULL OR s."estimated_cost" = 0) ' +
  'AND s."estimated_cost" IS DISTINCT FROM c."repaired_cost" ' +
  'RETURNING s."artifact_id" ' +
  ") " +
  "SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM repaired) " +
  "INTO priced_selected, priced_written;";

const ARM_2_STATEMENT =
  "WITH candidates AS MATERIALIZED ( " +
  'SELECT s."artifact_id" ' +
  'FROM "session_detail" AS s ' +
  'WHERE s."estimated_cost" = 0 ' +
  "AND NOT EXISTS ( " +
  'SELECT 1 FROM "agent_session_token_usage" AS u ' +
  'WHERE u."agent_session_id" = s."artifact_id" ' +
  ") " +
  "AND NOT EXISTS ( " +
  'SELECT 1 FROM "agent_session_usage_rollups" AS r ' +
  'WHERE r."artifact_id" = s."artifact_id" ' +
  'AND (r."estimated_cost" > 0 ' +
  'OR r."input_tokens" + r."output_tokens" ' +
  '+ r."cache_read_tokens" + r."cache_write_tokens" > 0) ' +
  ") " +
  "LIMIT max_inline_rows + 1 " +
  "), cleared AS ( " +
  'UPDATE "session_detail" AS s ' +
  'SET "estimated_cost" = NULL ' +
  "FROM candidates AS c " +
  'WHERE s."artifact_id" = c."artifact_id" ' +
  'AND s."estimated_cost" = 0 ' +
  'RETURNING s."artifact_id" ' +
  ") " +
  "SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM cleared) " +
  "INTO unknown_selected, unknown_written;";

const TOKEN_USAGE_EXISTENCE_PROBE =
  "NOT EXISTS ( " +
  'SELECT 1 FROM "agent_session_token_usage" AS u ' +
  'WHERE u."agent_session_id" = s."artifact_id" ' +
  ")";

const TOKEN_USAGE_TABLE = '"agent_session_token_usage"';

const ARM_1_GUARD = "IF priced_selected > max_inline_rows THEN";
const ARM_2_GUARD = "IF unknown_selected > max_inline_rows THEN";

const USING_HINT_LITERAL_G = /USING HINT =\s*'((?:[^']|'')*)'/g;

const RAISE_MESSAGE_LITERAL_G = /RAISE EXCEPTION\s+'((?:[^']|'')*)'/g;

function rawSql(): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "prisma",
      "migrations",
      MIGRATION,
      "migration.sql"
    ),
    "utf8"
  );
}

function sqlLiterals(pattern: RegExp, label: string): string[] {
  const found = [...rawSql().matchAll(pattern)].map((match) =>
    match[1].replaceAll("''", "'")
  );
  if (found.length === 0) {
    throw new Error(`${MIGRATION}: no ${label} literal found`);
  }
  return found;
}

function flatDdl(): string {
  return migrationDdl(MIGRATION).replace(WHITESPACE_G, " ");
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe(`${MIGRATION} arm 1: copy the priced rollup`, () => {
  it("repairs positive-only, from the PK-joined rollup, over unknowns only", () => {
    expect(flatDdl()).toContain(ARM_1_STATEMENT);
  });

  it("cannot fan out: no aggregate over the source, no grouping", () => {
    const flat = flatDdl();
    expect(flat).not.toMatch(GROUP_BY_RE);
    expect(flat).not.toMatch(SUM_CALL_RE);
  });
});

describe(`${MIGRATION} arm 2: clear the fabricated zero`, () => {
  it("clears only the zeros no source can vouch for", () => {
    expect(flatDdl()).toContain(ARM_2_STATEMENT);
  });

  it("probes the per-model token table for existence and never reads a value from it", () => {
    const flat = flatDdl();
    expect(flat).toContain(TOKEN_USAGE_EXISTENCE_PROBE);
    expect(occurrences(flat, TOKEN_USAGE_TABLE)).toBe(1);
    expect(flat).not.toContain('u."estimated_cost"');
    expect(flat).not.toContain('u."input_tokens"');
  });

  it("touches only an exact stored zero, never a NULL and never arm 1's output", () => {
    expect(flatDdl()).toContain(
      'FROM "session_detail" AS s WHERE s."estimated_cost" = 0 AND NOT EXISTS'
    );
  });
});

describe(`${MIGRATION} writes`, () => {
  it("assigns estimated_cost and nothing else, in both arms", () => {
    const clauses = [...flatDdl().matchAll(SET_CLAUSE_G)].map(
      (match) => match[1]
    );
    expect(clauses).toEqual([
      '"estimated_cost" = c."repaired_cost"',
      '"estimated_cost" = NULL',
    ]);
  });

  it("changes no schema", () => {
    expect(flatDdl()).not.toMatch(SCHEMA_CHANGE_RE);
  });

  it("deletes, truncates and inserts nothing", () => {
    expect(flatDdl()).not.toMatch(ROW_DESTRUCTION_RE);
  });
});

describe(`${MIGRATION} inline ceiling`, () => {
  it("declares one ceiling and guards both arms against it", () => {
    const flat = flatDdl();
    expect(occurrences(flat, "max_inline_rows CONSTANT bigint := 250000")).toBe(
      1
    );
    expect(occurrences(flat, "RAISE EXCEPTION")).toBe(2);
    expect(flat).toContain(ARM_1_GUARD);
    expect(flat).toContain(ARM_2_GUARD);
  });

  it("caps each arm's selected set at the ceiling plus one", () => {
    expect(occurrences(flatDdl(), "LIMIT max_inline_rows + 1")).toBe(2);
  });

  it("aborts on arm 1's ceiling before arm 2 runs", () => {
    const flat = flatDdl();
    expect(flat.indexOf(ARM_1_STATEMENT)).toBeLessThan(
      flat.indexOf(ARM_1_GUARD)
    );
    expect(flat.indexOf(ARM_1_GUARD)).toBeLessThan(
      flat.indexOf(ARM_2_STATEMENT)
    );
    expect(flat.indexOf(ARM_2_STATEMENT)).toBeLessThan(
      flat.indexOf(ARM_2_GUARD)
    );
  });

  it("names the operator recovery path where the P0001 handler will show it", () => {
    const messages = sqlLiterals(RAISE_MESSAGE_LITERAL_G, "RAISE EXCEPTION");
    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message).toContain(
        `prisma migrate resolve --rolled-back ${MIGRATION}`
      );
      expect(message).toContain("batched drain");
      expect(message).toContain("re-run the deploy");
      expect(message).not.toContain("\n");
    }
    expect(messages[0]).toContain("arm 1 batched drain");
    expect(messages[1]).toContain("arm 2 batched drain");
  });

  it("still carries a hint for the psql reader", () => {
    const hints = sqlLiterals(USING_HINT_LITERAL_G, "USING HINT");
    expect(hints).toHaveLength(2);
    for (const hint of hints) {
      expect(hint).toContain("stands alone");
      expect(hint).toContain("Nothing it wrote was committed");
    }
  });
});

describe(`${MIGRATION} blast radius`, () => {
  it("puts no statement outside the guarded block", () => {
    const statements = flatDdl()
      .split("$iss8517$")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    expect(statements).toHaveLength(3);
    expect(statements[0]).toBe("DO");
    expect(statements[2]).toBe(";");
  });
});
