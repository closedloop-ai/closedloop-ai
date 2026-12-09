import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const DOCUMENT_MIGRATION =
  "20260921151607_iss9938_search_document_document_status_repair";
const LOOP_MIGRATION =
  "20260921151657_iss9938_search_document_loop_status_repair";

const WHITESPACE_G = /\s+/g;
const ROW_DESTRUCTION_RE = /\b(DELETE|TRUNCATE|INSERT)\b/i;
const SCHEMA_CHANGE_RE = /\b(ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE)\b/i;

const SET_CLAUSE_G = /SET\s+(.+?)\s+FROM\s/g;

type RepairMigration = {
  corpus: string;
  migration: string;
  statement: string;
  conjuncts: string[];
  drainEnd: string;
  sibling: string;
};

const REPAIRS: RepairMigration[] = [
  {
    corpus: "document",
    migration: DOCUMENT_MIGRATION,
    statement:
      "WITH candidates AS MATERIALIZED ( " +
      'SELECT sd."id", sd."status" AS seen_status, a."status" AS source_status ' +
      'FROM "search_document" AS sd ' +
      'JOIN "artifacts" AS a ' +
      'ON a."id" = sd."entity_id" ' +
      'AND a."organization_id" = sd."organization_id" ' +
      "WHERE sd.\"entity_type\" = 'document' " +
      'AND sd."status" IS DISTINCT FROM a."status" ' +
      "LIMIT max_inline_rows + 1 " +
      "), repaired AS ( " +
      'UPDATE "search_document" AS sd ' +
      'SET "status" = c."source_status" ' +
      "FROM candidates AS c " +
      'WHERE sd."id" = c."id" ' +
      'AND sd."status" IS NOT DISTINCT FROM c."seen_status" ' +
      'RETURNING sd."id" ' +
      ") " +
      "SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM repaired) " +
      "INTO stale_selected, stale_written;",
    conjuncts: [
      "sd.\"entity_type\" = 'document'",
      'sd."status" IS DISTINCT FROM a."status"',
      'a."organization_id" = sd."organization_id"',
    ],
    drainEnd: "Because this is idempotent",
    sibling: LOOP_MIGRATION,
  },
  {
    corpus: "loop",
    migration: LOOP_MIGRATION,
    statement:
      "WITH candidates AS MATERIALIZED ( " +
      'SELECT sd."id", sd."status" AS seen_status, l."status"::text AS source_status ' +
      'FROM "search_document" AS sd ' +
      'JOIN "loops" AS l ' +
      'ON l."id" = sd."entity_id" ' +
      'AND l."organization_id" = sd."organization_id" ' +
      "WHERE sd.\"entity_type\" = 'loop' " +
      'AND sd."status" IS DISTINCT FROM l."status"::text ' +
      "LIMIT max_inline_rows + 1 " +
      "), repaired AS ( " +
      'UPDATE "search_document" AS sd ' +
      'SET "status" = c."source_status" ' +
      "FROM candidates AS c " +
      'WHERE sd."id" = c."id" ' +
      'AND sd."status" IS NOT DISTINCT FROM c."seen_status" ' +
      'RETURNING sd."id" ' +
      ") " +
      "SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM repaired) " +
      "INTO stale_selected, stale_written;",
    conjuncts: [
      "sd.\"entity_type\" = 'loop'",
      'sd."status" IS DISTINCT FROM l."status"::text',
      'l."organization_id" = sd."organization_id"',
    ],
    drainEnd: "DO $iss9938_loop$",
    sibling: DOCUMENT_MIGRATION,
  },
];

for (const repair of REPAIRS) {
  describe(`${repair.migration} migration SQL`, () => {
    it("repairs with exactly the shipped single-snapshot statement", () => {
      expect(normalized(repair.migration)).toContain(repair.statement);
    });

    it("assigns status and nothing else", () => {
      const clauses = [
        ...normalized(repair.migration).matchAll(SET_CLAUSE_G),
      ].map((match) => match[1]);
      expect(clauses).toEqual(['"status" = c."source_status"']);
    });

    it("never destroys or restructures rows", () => {
      const ddl = migrationDdl(repair.migration);
      expect(ROW_DESTRUCTION_RE.test(ddl)).toBe(false);
      expect(SCHEMA_CHANGE_RE.test(ddl)).toBe(false);
    });

    it("bounds the rows one transaction may lock, and aborts above it", () => {
      const ddl = normalized(repair.migration);
      expect(ddl).toContain("max_inline_rows CONSTANT bigint := 250000");
      expect(ddl).toContain("IF stale_selected > max_inline_rows THEN");
      expect(ddl).toContain("RAISE EXCEPTION");
    });

    it("bounds how long it will wait for a row lock", () => {
      expect(normalized(repair.migration)).toContain(
        "PERFORM set_config('lock_timeout', '5s', true);"
      );
    });

    it("puts the recovery steps in the RAISE MESSAGE, not only the HINT", () => {
      const raw = rawMigrationSql(repair.migration);
      const message = raw.slice(
        raw.indexOf("RAISE EXCEPTION"),
        raw.indexOf("USING HINT")
      );
      expect(message).toContain("prisma migrate resolve --rolled-back");
      expect(message).toContain(repair.migration);
      expect(message).toContain("batched drain");
      expect(message).not.toContain(repair.sibling);
    });

    it("carries a pre-deploy count and a drain whose predicate matches the repair", () => {
      const header = rawMigrationSql(repair.migration).replace(
        WHITESPACE_G,
        " "
      );
      const countQuery = between(
        repair.migration,
        header,
        "SELECT count(*)",
        ";"
      );
      const drain = between(
        repair.migration,
        header,
        String.raw`\set batch`,
        repair.drainEnd
      );

      expect(drain).toContain("FOR UPDATE OF sd SKIP LOCKED");
      expect(drain).toContain('SET "status" = stale."source_status"');
      expect(drain).toContain(
        'AND sd."status" IS NOT DISTINCT FROM stale."seen_status"'
      );
      for (const conjunct of repair.conjuncts) {
        expect(countQuery).toContain(conjunct);
        expect(drain).toContain(conjunct);
        expect(normalized(repair.migration)).toContain(conjunct);
      }
    });
  });
}

function rawMigrationSql(migration: string): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "prisma",
      "migrations",
      migration,
      "migration.sql"
    ),
    "utf8"
  );
}

function normalized(migration: string): string {
  return migrationDdl(migration).replace(WHITESPACE_G, " ").trim();
}

function between(
  migration: string,
  source: string,
  start: string,
  end: string
): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from === -1 || to === -1) {
    throw new Error(`${migration}: header section ${start}…${end} not found`);
  }
  return source.slice(from, to);
}
