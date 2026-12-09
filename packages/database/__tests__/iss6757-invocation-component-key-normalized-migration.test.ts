import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations";

const COLUMN_MIGRATION =
  "20260820140000_iss6757_invocation_component_key_normalized";
const BACKFILL_MIGRATION =
  "20260820140100_iss6757_backfill_invocation_component_key_normalized";
const INDEX_MIGRATION =
  "20260820140200_iss6757_invocation_component_key_normalized_index";

const TABLE = "agent_component_invocations";
const COLUMN = "component_key_normalized";
const INDEX_NAME = "idx_aci_kind_key_normalized_unattributed";
const TRIGGER_NAME = "trg_aci_fold_component_key";

const MAX_IDENTIFIER_LENGTH = 63;

const LINE_COMMENT_G = /--[^\n]*/g;
const BLOCK_COMMENT_G = /\/\*[\s\S]*?\*\//g;
const WHITESPACE_G = /\s+/g;
const CREATE_INDEX_HEAD_G =
  /CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"\s*\(/gi;
const WHERE_CLAUSE_RE = /^\s*WHERE\s+([^;]+);/i;
const ANY_CREATE_INDEX_G = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi;
const TRANSACTION_CONTROL_RE =
  /\b(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i;
const DOLLAR_QUOTE_RE = /\$[A-Za-z_]*\$/;
const DROP_OR_ALTER_INDEX_RE = /\b(?:DROP|ALTER)\s+INDEX\b/i;
const CONCURRENTLY_RE = /\bCONCURRENTLY\b/i;
const NOT_NULL_RE = /NOT\s+NULL/i;
const DEFAULT_RE = /DEFAULT/i;
const FOR_EACH_ROW_RE = /FOR\s+EACH\s+ROW/i;
const ALTER_TABLE_RE = /\bALTER\s+TABLE\b/i;
const ADD_COLUMN_RE =
  /ALTER\s+TABLE\s+"([^"]+)"\s+ADD\s+COLUMN\s+"([^"]+)"\s+(\w+)\s*;/i;
const TRIGGER_FUNCTION_BODY_RE = /AS\s+\$fn\$([\s\S]*?)\$fn\$/i;
const CREATE_TRIGGER_RE =
  /CREATE\s+TRIGGER\s+(\S+)\s+([\s\S]*?)\s+ON\s+"([^"]+)"([\s\S]*?);/i;
const UPDATE_STATEMENT_RE = /UPDATE\s+"([^"]+)"\s+SET\s+([\s\S]*?);/i;
const ANY_UPDATE_G = /\bUPDATE\s+"/gi;

type ParsedIndex = {
  name: string;
  table: string;
  keys: string;
  where: string | null;
  concurrent: boolean;
  unique: boolean;
  ifNotExists: boolean;
};

const COLUMN_SQL = readMigration(COLUMN_MIGRATION);
const BACKFILL_SQL = readMigration(BACKFILL_MIGRATION);
const INDEX_SQL = readMigration(INDEX_MIGRATION);
const INDEX_CODE = stripSqlComments(INDEX_SQL);
const PARSED_INDEXES = parseCreateIndexStatements(INDEX_CODE);

describe(`${COLUMN_MIGRATION} column + trigger DDL`, () => {
  it("adds the derived column as a nullable TEXT on the invocation table", () => {
    const match = stripSqlComments(COLUMN_SQL).match(ADD_COLUMN_RE);

    expect(match).not.toBeNull();
    expect(match?.[1]).toBe(TABLE);
    expect(match?.[2]).toBe(COLUMN);
    expect(match?.[3]?.toUpperCase()).toBe("TEXT");
    expect(match?.[0]).not.toMatch(NOT_NULL_RE);
    expect(match?.[0]).not.toMatch(DEFAULT_RE);
  });

  it("folds with lower(component_key) — the expression the read side mirrors", () => {
    const body = stripSqlComments(COLUMN_SQL).match(TRIGGER_FUNCTION_BODY_RE);

    expect(body).not.toBeNull();
    expect(normalizeWhitespace(body?.[1] ?? "")).toContain(
      `NEW."${COLUMN}" := lower(NEW."component_key");`
    );
  });

  it("fires BEFORE INSERT and BEFORE UPDATE OF both key columns, per row", () => {
    const match = stripSqlComments(COLUMN_SQL).match(CREATE_TRIGGER_RE);

    expect(match).not.toBeNull();
    expect(match?.[1]).toBe(TRIGGER_NAME);
    expect(match?.[3]).toBe(TABLE);
    const timing = normalizeWhitespace(match?.[2] ?? "").toUpperCase();
    expect(timing).toBe(
      'BEFORE INSERT OR UPDATE OF "COMPONENT_KEY", "COMPONENT_KEY_NORMALIZED"'
    );
    expect(normalizeWhitespace(match?.[4] ?? "")).toMatch(FOR_EACH_ROW_RE);
  });

  it("builds no index, so its dollar-quoted body cannot strand a CONCURRENTLY build", () => {
    expect(CONCURRENTLY_RE.test(stripSqlComments(COLUMN_SQL))).toBe(false);
    expect(stripSqlComments(COLUMN_SQL).match(ANY_CREATE_INDEX_G)).toBeNull();
  });
});

describe(`${BACKFILL_MIGRATION} data migration`, () => {
  it("backfills only the rows the trigger could not have reached", () => {
    const code = stripSqlComments(BACKFILL_SQL);
    const match = code.match(UPDATE_STATEMENT_RE);

    expect(match).not.toBeNull();
    expect(match?.[1]).toBe(TABLE);
    expect(normalizeWhitespace(match?.[2] ?? "")).toBe(
      `"${COLUMN}" = lower("component_key") WHERE "${COLUMN}" IS NULL`
    );
    expect(code.match(ANY_UPDATE_G) ?? []).toHaveLength(1);
  });

  it("carries no DDL, so it does not re-take ACCESS EXCLUSIVE on the table", () => {
    const code = stripSqlComments(BACKFILL_SQL);

    expect(code).not.toMatch(ALTER_TABLE_RE);
    expect(code.match(ANY_CREATE_INDEX_G)).toBeNull();
  });
});

describe(`${INDEX_MIGRATION} index DDL`, () => {
  it("creates exactly the one expected index and nothing else", () => {
    expect(PARSED_INDEXES.map((index) => index.name)).toEqual([INDEX_NAME]);
    expect(INDEX_CODE.match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(
      PARSED_INDEXES.length
    );
  });

  it("indexes the exact two equalities the fallback arm filters on, in order", () => {
    const parsed = requireParsedIndex();

    expect(parsed.table).toBe(TABLE);
    expect(parsed.keys).toBe(`"component_kind", "${COLUMN}"`);
  });

  it("stays partial on the arm's own IS NULL predicate", () => {
    expect(requireParsedIndex().where).toBe('"agent_component_id" IS NULL');
  });

  it("is a non-unique CONCURRENTLY build with no IF NOT EXISTS", () => {
    const parsed = requireParsedIndex();

    expect(parsed.concurrent).toBe(true);
    expect(parsed.unique).toBe(false);
    expect(parsed.ifNotExists).toBe(false);
  });

  it("fits PostgreSQL's identifier limit without silent truncation", () => {
    expect(requireParsedIndex().name.length).toBeLessThanOrEqual(
      MAX_IDENTIFIER_LENGTH
    );
  });

  it("stays bare top-level SQL so Prisma does not wrap it in a transaction", () => {
    expect(TRANSACTION_CONTROL_RE.test(INDEX_CODE)).toBe(false);
    expect(DOLLAR_QUOTE_RE.test(INDEX_CODE)).toBe(false);
    expect(DROP_OR_ALTER_INDEX_RE.test(INDEX_CODE)).toBe(false);
  });

  it("is registered for the preview prestamp skip", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      INDEX_MIGRATION
    );
  });
});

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

function requireParsedIndex(): ParsedIndex {
  const parsed = PARSED_INDEXES.find((index) => index.name === INDEX_NAME);
  if (!parsed) {
    throw new Error(
      `${INDEX_MIGRATION}: no CREATE INDEX statement named "${INDEX_NAME}" was parsed from migration.sql`
    );
  }
  return parsed;
}

function stripSqlComments(sql: string): string {
  return sql.replace(BLOCK_COMMENT_G, " ").replace(LINE_COMMENT_G, " ");
}

function parseCreateIndexStatements(code: string): ParsedIndex[] {
  const statements: ParsedIndex[] = [];
  CREATE_INDEX_HEAD_G.lastIndex = 0;
  for (const match of code.matchAll(CREATE_INDEX_HEAD_G)) {
    const keysStart = (match.index ?? 0) + match[0].length;
    const keysEnd = findMatchingParen(code, keysStart);
    const whereMatch = code.slice(keysEnd + 1).match(WHERE_CLAUSE_RE);
    statements.push({
      name: match[4],
      table: match[5],
      keys: normalizeWhitespace(code.slice(keysStart, keysEnd)),
      where: whereMatch ? normalizeWhitespace(whereMatch[1]) : null,
      concurrent: Boolean(match[2]),
      unique: Boolean(match[1]),
      ifNotExists: Boolean(match[3]),
    });
  }
  return statements;
}

function findMatchingParen(code: string, start: number): number {
  let depth = 1;
  for (let index = start; index < code.length; index += 1) {
    if (code[index] === "(") {
      depth += 1;
    }
    if (code[index] === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error(
    `${INDEX_MIGRATION}: unbalanced parentheses in a CREATE INDEX key list at offset ${start}`
  );
}

function normalizeWhitespace(value: string): string {
  return value.replace(WHITESPACE_G, " ").trim();
}
