import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const COLUMN_MIGRATION =
  "20260820120000_iss6756_component_session_usage_normalized_key";
const BACKFILL_MIGRATION =
  "20260820120100_iss6756_backfill_component_key_normalized";
const INDEX_MIGRATION =
  "20260820120200_iss6756_component_session_usage_normalized_key_index";

const TABLE = "agent_component_session_usage";
const COLUMN = "component_key_normalized";
const FOLD_FUNCTION = "agent_component_session_usage_normalized_key";
const TRIGGER_FUNCTION = "set_agent_component_session_usage_normalized_key";
const TRIGGER = "agent_component_session_usage_normalized_key_sync";
const INDEX = "agent_component_session_usage_kind_key_norm_idx";

const MAX_IDENTIFIER_LENGTH = 63;

const EXPECTED_FOLD_BODY = String.raw`SELECT btrim( lower($1), E'\t\n\u000B\f\r \u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF' )`;

const LINE_COMMENT_G = /--[^\n]*/g;
const BLOCK_COMMENT_G = /\/\*[\s\S]*?\*\//g;
const WHITESPACE_G = /\s+/g;

const ANY_CREATE_INDEX_RE = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i;
const ANY_UPDATE_RE = /\bUPDATE\s+"?agent_component_session_usage"?/i;
const TRANSACTION_CONTROL_RE =
  /\b(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i;
const DOLLAR_QUOTE_RE = /\$[A-Za-z_]*\$/;
const DROP_OR_ALTER_INDEX_RE = /\b(?:DROP|ALTER)\s+INDEX\b/i;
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

const COLUMN_SQL = normalizeWhitespace(
  stripSqlComments(readMigration(COLUMN_MIGRATION))
);
const BACKFILL_SQL = normalizeWhitespace(
  stripSqlComments(readMigration(BACKFILL_MIGRATION))
);
const INDEX_SQL = normalizeWhitespace(
  stripSqlComments(readMigration(INDEX_MIGRATION))
);

function foldFunctionStatement(): string {
  const marker = `CREATE FUNCTION "${FOLD_FUNCTION}"`;
  const start = COLUMN_SQL.indexOf(marker);
  if (start === -1) {
    throw new Error(
      `${COLUMN_MIGRATION}: no CREATE FUNCTION "${FOLD_FUNCTION}" statement was found in migration.sql`
    );
  }
  const end = COLUMN_SQL.indexOf("CREATE FUNCTION", start + marker.length);
  return end === -1 ? COLUMN_SQL.slice(start) : COLUMN_SQL.slice(start, end);
}

describe(`${COLUMN_MIGRATION} (column + fold + trigger)`, () => {
  it("adds the column NOT NULL with a constant default so the ALTER stays metadata-only", () => {
    expect(COLUMN_SQL).toContain(
      `ALTER TABLE "${TABLE}" ADD COLUMN "${COLUMN}" TEXT NOT NULL DEFAULT ''`
    );
  });

  it("folds lower-then-trim, the order normalizeComponentKey uses", () => {
    expect(foldFunctionStatement()).toContain(
      `CREATE FUNCTION "${FOLD_FUNCTION}"("value" TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT AS $$ ${EXPECTED_FOLD_BODY} $$`
    );
  });

  it("trims JS's whole whitespace set, exactly — no member dropped, none added", () => {
    expect(foldFunctionStatement()).toContain(EXPECTED_FOLD_BODY);
  });

  it("derives the column from the fold function inside the trigger function", () => {
    expect(COLUMN_SQL).toContain(
      `NEW."${COLUMN}" := "${FOLD_FUNCTION}"(NEW."component_key")`
    );
  });

  it("fires BEFORE INSERT unconditionally and on UPDATE of either fold column", () => {
    expect(COLUMN_SQL).toContain(
      `CREATE TRIGGER "${TRIGGER}" BEFORE INSERT OR UPDATE OF "component_key", "${COLUMN}" ON "${TABLE}" FOR EACH ROW EXECUTE FUNCTION "${TRIGGER_FUNCTION}"()`
    );
  });

  it("carries neither the backfill nor the index build", () => {
    expect(ANY_UPDATE_RE.test(COLUMN_SQL)).toBe(false);
    expect(ANY_CREATE_INDEX_RE.test(COLUMN_SQL)).toBe(false);
  });
});

describe(`${BACKFILL_MIGRATION} (backfill)`, () => {
  it("rewrites the column through the SAME fold function the trigger calls", () => {
    expect(BACKFILL_SQL).toContain(
      `UPDATE "${TABLE}" SET "${COLUMN}" = "${FOLD_FUNCTION}"("component_key")`
    );
  });

  it("is retry-idempotent: its predicate is exactly the population it eliminates", () => {
    expect(BACKFILL_SQL).toContain(
      `WHERE "${COLUMN}" IS DISTINCT FROM "${FOLD_FUNCTION}"("component_key")`
    );
  });

  it("does not re-declare the fold expression", () => {
    expect(BACKFILL_SQL).not.toContain("btrim");
  });

  it("refuses to rewrite more rows inline than the lock budget affords", () => {
    expect(BACKFILL_SQL).toContain(
      "max_inline_rows CONSTANT bigint := 2000000"
    );
    expect(BACKFILL_SQL).toContain("RAISE EXCEPTION");
  });

  it("decides that with a BOUNDED probe, not a whole-table count", () => {
    expect(BACKFILL_SQL).toContain("LIMIT max_inline_rows + 1");
  });
});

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
    expect(
      INDEX_SQL.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? []
    ).toHaveLength(1);
  });

  it("is built on the exact (kind, folded key) prefix the reads can prove", () => {
    expect(parsed[0].name).toBe(INDEX);
    expect(parsed[0].table).toBe(TABLE);
    expect(parsed[0].keys).toBe(`"component_kind", "${COLUMN}"`);
  });

  it("is a non-unique CONCURRENTLY build with no IF NOT EXISTS", () => {
    expect(parsed[0].concurrent).toBe(true);
    expect(parsed[0].unique).toBe(false);
    expect(parsed[0].ifNotExists).toBe(false);
  });

  it("fits PostgreSQL's identifier limit without silent truncation", () => {
    expect(parsed[0].name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });

  it("stays bare top-level SQL so Prisma does not wrap it in a transaction", () => {
    expect(TRANSACTION_CONTROL_RE.test(INDEX_SQL)).toBe(false);
    expect(DOLLAR_QUOTE_RE.test(INDEX_SQL)).toBe(false);
    expect(DROP_OR_ALTER_INDEX_RE.test(INDEX_SQL)).toBe(false);
  });
});
