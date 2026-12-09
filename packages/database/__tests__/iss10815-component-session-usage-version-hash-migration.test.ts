import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const INDEX_MIGRATION =
  "20260921190000_iss10815_component_session_usage_version_hash_index";

const TABLE = "agent_component_session_usage";
const INDEX = "agent_component_session_usage_kind_version_hash_idx";
const SIBLING_INDEX = "agent_component_session_usage_kind_key_norm_idx";

const MAX_IDENTIFIER_LENGTH = 63;

const LINE_COMMENT_G = /--[^\n]*/g;
const BLOCK_COMMENT_G = /\/\*[\s\S]*?\*\//g;
const WHITESPACE_G = /\s+/g;

const TRANSACTION_CONTROL_RE =
  /\b(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i;
const DOLLAR_QUOTE_RE = /\$[A-Za-z_]*\$/;
const DROP_OR_ALTER_INDEX_RE = /\b(?:DROP|ALTER)\s+INDEX\b/i;
const ANY_DDL_BESIDES_INDEX_RE =
  /\b(?:ALTER\s+TABLE|CREATE\s+(?:TABLE|FUNCTION|TRIGGER)|UPDATE|DELETE\s+FROM)\b/i;
const ANY_CREATE_INDEX_G = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi;
const CREATE_INDEX_G =
  /CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"\s*\(([^)]*)\)/gi;

function readMigration(name: string): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "prisma",
      "migrations",
      name,
      "migration.sql"
    ),
    "utf8"
  );
}

function stripSqlComments(sql: string): string {
  return sql.replace(BLOCK_COMMENT_G, " ").replace(LINE_COMMENT_G, " ");
}

function normalizeWhitespace(value: string): string {
  return value.replace(WHITESPACE_G, " ").trim();
}

const INDEX_SQL = normalizeWhitespace(
  stripSqlComments(readMigration(INDEX_MIGRATION))
);

describe(`${INDEX_MIGRATION} (index)`, () => {
  const parsed = [...INDEX_SQL.matchAll(CREATE_INDEX_G)].map((match) => ({
    unique: Boolean(match[1]),
    concurrent: Boolean(match[2]),
    ifNotExists: Boolean(match[3]),
    name: match[4],
    table: match[5],
    keys: normalizeWhitespace(match[6]),
  }));

  it("builds exactly one index and nothing else", () => {
    expect(parsed).toHaveLength(1);
    expect(INDEX_SQL.match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(1);
  });

  it("carries no other DDL or data statement", () => {
    expect(ANY_DDL_BESIDES_INDEX_RE.test(INDEX_SQL)).toBe(false);
  });

  it("is built on (kind, version hash) IN THAT ORDER, the prefix the read binds", () => {
    expect(parsed[0].name).toBe(INDEX);
    expect(parsed[0].table).toBe(TABLE);
    expect(parsed[0].keys).toBe(`"component_kind", "component_version_hash"`);
  });

  it("is a non-unique CONCURRENTLY build with no IF NOT EXISTS", () => {
    expect(parsed[0].concurrent).toBe(true);
    expect(parsed[0].unique).toBe(false);
    expect(parsed[0].ifNotExists).toBe(false);
  });

  it("does not drop or replace the ISS-6756 sibling index", () => {
    expect(INDEX_SQL).not.toContain(SIBLING_INDEX);
    expect(DROP_OR_ALTER_INDEX_RE.test(INDEX_SQL)).toBe(false);
  });

  it("fits PostgreSQL's identifier limit without silent truncation", () => {
    expect(parsed[0].name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });

  it("stays bare top-level SQL so Prisma does not wrap it in a transaction", () => {
    expect(TRANSACTION_CONTROL_RE.test(INDEX_SQL)).toBe(false);
    expect(DOLLAR_QUOTE_RE.test(INDEX_SQL)).toBe(false);
  });
});
