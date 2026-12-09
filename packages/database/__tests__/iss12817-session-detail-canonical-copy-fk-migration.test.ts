import { describe, expect, it } from "vitest";
import {
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const COLUMN_MIGRATION =
  "20261103180000_iss12817_session_detail_canonical_copy_id";
const VALIDATE_MIGRATION =
  "20261103180300_iss12817_session_detail_canonical_copy_fk_validate";

const FOREIGN_KEY = "session_detail_canonical_copy_id_fkey";

const NOT_VALID_RE = /\bNOT\s+VALID\b/i;
const VALIDATE_STATEMENT_RE =
  /^ALTER\s+TABLE\s+"session_detail"\s+VALIDATE\s+CONSTRAINT\s+"session_detail_canonical_copy_id_fkey"$/i;
const LOCK_TIMEOUT_RE = /^SET\s+lock_timeout\s*=\s*'5s'$/i;
const WHITESPACE_G = /\s+/g;

describe(`${COLUMN_MIGRATION} canonical-copy foreign key`, () => {
  it("adds one foreign key from session_detail.canonical_copy_id to session_detail.artifact_id", () => {
    const added = parseForeignKeys(COLUMN_MIGRATION);

    expect(added).toHaveLength(1);
    expect(added[0].name).toBe(FOREIGN_KEY);
    expect(added[0].table).toBe("session_detail");
    expect(added[0].columns).toBe('"canonical_copy_id"');
    expect(added[0].referencedTable).toBe("session_detail");
    expect(added[0].referencedColumns).toBe('"artifact_id"');
  });

  it("sets copies' pointer NULL when their canonical copy is deleted, like the Prisma relation, and is added NOT VALID", () => {
    const [added] = parseForeignKeys(COLUMN_MIGRATION);

    expect(added.actions).toContain("ON DELETE SET NULL");
    expect(added.actions).toContain("ON UPDATE CASCADE");
    expect(added.actions).toMatch(NOT_VALID_RE);
  });

  it("builds no index; the copies index is its own concurrent migration", () => {
    expect(scanCreateIndexStatements(COLUMN_MIGRATION)).toEqual([]);
  });
});

describe(`${VALIDATE_MIGRATION} migration DDL`, () => {
  const statements = migrationDdl(VALIDATE_MIGRATION)
    .split(";")
    .map((statement) => statement.trim().replaceAll(WHITESPACE_G, " "))
    .filter((statement) => statement.length > 0);

  it("validates exactly the canonical-copy foreign key, under a lock timeout", () => {
    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatch(LOCK_TIMEOUT_RE);
    expect(statements[1]).toMatch(VALIDATE_STATEMENT_RE);
    expect(statements[2]).toBe("RESET lock_timeout");
  });

  it("adds no constraint of its own", () => {
    expect(parseForeignKeys(VALIDATE_MIGRATION)).toEqual([]);
  });
});
