import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const MIGRATION =
  "20260907140000_iss9665_search_document_unset_priority_backfill";

const WHITESPACE_G = /\s+/g;
const ROW_DESTRUCTION_RE = /\b(DELETE|TRUNCATE|INSERT)\b/i;
const SCHEMA_CHANGE_RE = /\b(ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE)\b/i;

const SET_CLAUSE_G = /SET\s+(.+?)\s+FROM\s/g;

const REPAIR_STATEMENT =
  "WITH candidates AS MATERIALIZED ( " +
  'SELECT sd."id" ' +
  'FROM "search_document" AS sd ' +
  'JOIN "artifacts" AS a ' +
  'ON a."id" = sd."entity_id" ' +
  'AND a."organization_id" = sd."organization_id" ' +
  "WHERE sd.\"entity_type\" = 'document' " +
  "AND sd.\"priority\" = 'MEDIUM' " +
  'AND a."priority" IS NULL ' +
  "LIMIT max_inline_rows + 1 " +
  "), cleared AS ( " +
  'UPDATE "search_document" AS sd ' +
  'SET "priority" = NULL ' +
  "FROM candidates AS c " +
  'WHERE sd."id" = c."id" ' +
  "AND sd.\"priority\" = 'MEDIUM' " +
  'RETURNING sd."id" ' +
  ") " +
  "SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM cleared) " +
  "INTO stale_selected, stale_written;";

const REPAIR_CONJUNCTS = [
  "sd.\"entity_type\" = 'document'",
  "sd.\"priority\" = 'MEDIUM'",
  'a."priority" IS NULL',
];

function rawMigrationSql(): string {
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

function normalized(): string {
  return migrationDdl(MIGRATION).replace(WHITESPACE_G, " ").trim();
}

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1) {
    throw new Error(`${MIGRATION}: header section ${start}…${end} not found`);
  }
  return source.slice(from, to);
}

describe(`${MIGRATION} migration SQL`, () => {
  it("repairs with exactly the shipped single-snapshot statement", () => {
    expect(normalized()).toContain(REPAIR_STATEMENT);
  });

  it("assigns priority and nothing else", () => {
    const clauses = [...normalized().matchAll(SET_CLAUSE_G)].map(
      (match) => match[1]
    );
    expect(clauses).toEqual(['"priority" = NULL']);
  });

  it("never destroys or restructures rows", () => {
    const ddl = migrationDdl(MIGRATION);
    expect(ROW_DESTRUCTION_RE.test(ddl)).toBe(false);
    expect(SCHEMA_CHANGE_RE.test(ddl)).toBe(false);
  });

  it("bounds the rows one transaction may lock, and aborts above it", () => {
    const ddl = normalized();
    expect(ddl).toContain("max_inline_rows CONSTANT bigint := 250000");
    expect(ddl).toContain("IF stale_selected > max_inline_rows THEN");
    expect(ddl).toContain("RAISE EXCEPTION");
  });

  it("puts the recovery steps in the RAISE MESSAGE, not only the HINT", () => {
    const raw = rawMigrationSql();
    const message = raw.slice(
      raw.indexOf("RAISE EXCEPTION"),
      raw.indexOf("USING HINT")
    );
    expect(message).toContain("prisma migrate resolve --rolled-back");
    expect(message).toContain(MIGRATION);
    expect(message).toContain("batched drain");
  });

  it("carries a pre-deploy count and a drain whose predicate matches the repair", () => {
    const header = rawMigrationSql().replace(WHITESPACE_G, " ");
    const countQuery = between(header, "SELECT count(*)", ";");
    const drain = between(header, String.raw`\set batch`, "This migration");

    expect(drain).toContain("FOR UPDATE OF sd SKIP LOCKED");
    expect(drain).toContain('SET "priority" = NULL');
    for (const conjunct of REPAIR_CONJUNCTS) {
      expect(countQuery).toContain(conjunct);
      expect(drain).toContain(conjunct);
      expect(normalized()).toContain(conjunct);
    }
  });
});
