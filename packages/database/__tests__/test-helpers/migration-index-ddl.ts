import { readFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_IDENTIFIER_LENGTH = 63;

const LINE_COMMENT_G = /--[^\n]*/g;
const CREATE_INDEX_RE =
  /CREATE\s+INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"\s*(USING\s+(\w+)\s*)?\(([^)]*)\)/i;

export const ANY_CREATE_INDEX_G = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi;

export const TRANSACTION_WRAP_TRIGGER_G =
  /\$\$|\bBEGIN\b|\bCOMMIT\b|\bDROP\s+INDEX\b/gi;

const CREATE_INDEX_HEAD_G =
  /CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"\s*(?:USING\s+(\w+)\s*)?\(/gi;

const FOREIGN_KEY_G =
  /ALTER\s+TABLE\s+"([^"]+)"\s+ADD\s+CONSTRAINT\s+"([^"]+)"\s+FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+"([^"]+)"\s*\(([^)]*)\)([^;]*);/gi;

const WHITESPACE_G = /\s+/g;

const INDEX_PREDICATE_RE = /\bWHERE\b\s+(.+)$/i;

export type ParsedIndex = {
  name: string;
  table: string;
  method: string;
  keys: string[];
  concurrently: boolean;
  ifNotExists: boolean;
  predicate: string | null;
};

export function migrationDdl(migrationName: string): string {
  const path = join(
    import.meta.dirname,
    "..",
    "..",
    "prisma",
    "migrations",
    migrationName,
    "migration.sql"
  );
  return readFileSync(path, "utf8").replaceAll(LINE_COMMENT_G, "");
}

export function parseIndexes(migrationName: string): ParsedIndex[] {
  return migrationDdl(migrationName)
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
    .map((statement) => {
      const match = CREATE_INDEX_RE.exec(statement);
      if (!match) {
        throw new Error(`unparsed statement in migration: ${statement}`);
      }
      return {
        name: match[3],
        table: match[4],
        method: (match[6] ?? "btree").toLowerCase(),
        keys: match[7].split(",").map((key) => key.trim().replaceAll('"', "")),
        concurrently: Boolean(match[1]),
        ifNotExists: Boolean(match[2]),
        predicate: parsePredicate(statement.slice(match[0].length)),
      };
    });
}

export function indexNamed(migrationName: string, name: string): ParsedIndex {
  const found = parseIndexes(migrationName).find(
    (index) => index.name === name
  );
  if (!found) {
    throw new Error(`no index named ${name} in ${migrationName}`);
  }
  return found;
}

export type ParsedIndexStatement = ParsedIndex & { unique: boolean };

export type ParsedForeignKey = {
  table: string;
  name: string;
  columns: string;
  referencedTable: string;
  referencedColumns: string;
  actions: string;
};

export function scanCreateIndexStatements(
  migrationName: string
): ParsedIndexStatement[] {
  const code = migrationDdl(migrationName);
  const statements: ParsedIndexStatement[] = [];
  for (const match of code.matchAll(CREATE_INDEX_HEAD_G)) {
    const keysStart = (match.index ?? 0) + match[0].length;
    const keyList = splitKeyList(code, keysStart, migrationName);
    const tailEnd = code.indexOf(";", keyList.end);
    statements.push({
      concurrently: Boolean(match[2]),
      ifNotExists: Boolean(match[3]),
      keys: keyList.keys,
      method: (match[6] ?? "btree").toLowerCase(),
      name: match[4],
      predicate: parsePredicate(
        code.slice(keyList.end + 1, tailEnd === -1 ? undefined : tailEnd)
      ),
      table: match[5],
      unique: Boolean(match[1]),
    });
  }
  return statements;
}

export function parseForeignKeys(migrationName: string): ParsedForeignKey[] {
  const statements: ParsedForeignKey[] = [];
  for (const match of migrationDdl(migrationName).matchAll(FOREIGN_KEY_G)) {
    statements.push({
      actions: normalizeWhitespace(match[6]).toUpperCase(),
      columns: normalizeWhitespace(match[3]),
      name: match[2],
      referencedColumns: normalizeWhitespace(match[5]),
      referencedTable: match[4],
      table: match[1],
    });
  }
  return statements;
}

function splitKeyList(
  code: string,
  start: number,
  migrationName: string
): { keys: string[]; end: number } {
  let depth = 1;
  for (let index = start; index < code.length; index += 1) {
    if (code[index] === "(") {
      depth += 1;
    }
    if (code[index] === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          keys: code
            .slice(start, index)
            .split(",")
            .map((key) => key.trim().replaceAll('"', "")),
          end: index,
        };
      }
    }
  }
  throw new Error(
    `${migrationName}: unbalanced parentheses in an index key list at offset ${start}`
  );
}

function parsePredicate(tail: string): string | null {
  const normalized = normalizeWhitespace(tail);
  const match = INDEX_PREDICATE_RE.exec(normalized);
  return match ? match[1].trim() : null;
}

function normalizeWhitespace(value: string): string {
  return value.replace(WHITESPACE_G, " ").trim();
}
