import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  indexNamed,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  parseIndexes,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const COLUMNS_MIGRATION = "20261030130000_iss13034_session_detail_list_columns";
const NOT_NULL_MIGRATION =
  "20261030130300_iss13034_session_detail_organization_not_null";
const INDEX_MIGRATION =
  "20261030130400_iss13034_session_detail_org_activity_idx";

const FOREIGN_KEY = "session_detail_organization_id_fkey";
const INDEX = "session_detail_org_last_activity_idx";

const ORDERED_KEYS = [
  "organization_id",
  "last_activity_at DESC",
  "artifact_id DESC",
];

const NOT_VALID_RE = /\bNOT\s+VALID\b/i;
const VALIDATE_FOREIGN_KEY_RE =
  /ALTER\s+TABLE\s+"session_detail"\s+VALIDATE\s+CONSTRAINT\s+"session_detail_organization_id_fkey"/i;

describe(`${COLUMNS_MIGRATION} organization foreign key`, () => {
  it("adds one foreign key from session_detail.organization_id to organizations", () => {
    const added = parseForeignKeys(COLUMNS_MIGRATION);

    expect(added).toHaveLength(1);
    expect(added[0].name).toBe(FOREIGN_KEY);
    expect(added[0].table).toBe("session_detail");
    expect(added[0].columns).toBe('"organization_id"');
    expect(added[0].referencedTable).toBe("organizations");
    expect(added[0].referencedColumns).toBe('"id"');
  });

  it("cascades like the Prisma relation, and is added NOT VALID", () => {
    const [added] = parseForeignKeys(COLUMNS_MIGRATION);

    expect(added.actions).toContain("ON DELETE CASCADE");
    expect(added.actions).toContain("ON UPDATE CASCADE");
    expect(added.actions).toMatch(NOT_VALID_RE);
  });

  it("is validated by the NOT NULL migration", () => {
    expect(migrationDdl(NOT_NULL_MIGRATION)).toMatch(VALIDATE_FOREIGN_KEY_RE);
  });

  it("builds no index", () => {
    expect(scanCreateIndexStatements(COLUMNS_MIGRATION)).toEqual([]);
  });
});

describe(`${INDEX_MIGRATION} migration DDL`, () => {
  it("creates exactly one index", () => {
    expect(parseIndexes(INDEX_MIGRATION)).toHaveLength(1);
  });

  it("indexes session_detail on the org, then the default order", () => {
    const index = indexNamed(INDEX_MIGRATION, INDEX);

    expect(index.table).toBe("session_detail");
    expect(index.keys).toEqual(ORDERED_KEYS);
    expect(index.method).toBe("btree");
    expect(index.predicate).toBeNull();
  });

  it("builds concurrently, and without IF NOT EXISTS", () => {
    const index = indexNamed(INDEX_MIGRATION, INDEX);

    expect(index.concurrently).toBe(true);
    expect(index.ifNotExists).toBe(false);
  });

  it("keeps the file to bare statements Prisma will not wrap in a transaction", () => {
    expect(
      migrationDdl(INDEX_MIGRATION).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("is registered as skippable on preview, under the name it ships under", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      INDEX_MIGRATION
    );
  });

  it("names an index Postgres will not silently truncate", () => {
    expect(INDEX.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });
});
