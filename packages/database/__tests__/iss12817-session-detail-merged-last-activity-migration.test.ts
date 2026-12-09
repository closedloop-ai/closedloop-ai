import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const LIST_INDEX_MIGRATION =
  "20261103180450_iss12817_session_detail_logical_last_activity_idx";
const SUMMARY_INDEX_MIGRATION =
  "20261103180460_iss12817_session_detail_merged_last_activity_idx";

const LIST_INDEX = "session_detail_org_logical_last_activity_idx";
const SUMMARY_INDEX = "session_detail_org_merged_last_activity_idx";

const INDEXES = [
  {
    migration: LIST_INDEX_MIGRATION,
    name: LIST_INDEX,
    keys: "organization_id, (COALESCE(merged_last_activity_at, last_activity_at)) DESC, artifact_id DESC",
    predicate: "(canonical_copy_id IS NULL)",
  },
  {
    migration: SUMMARY_INDEX_MIGRATION,
    name: SUMMARY_INDEX,
    keys: "organization_id, merged_last_activity_at",
    predicate: "(merged_last_activity_at IS NOT NULL)",
  },
] as const;

describe.each(INDEXES)("$migration migration DDL", (expected) => {
  it("creates exactly one index, on session_detail, with its keys and predicate", () => {
    const statements = scanCreateIndexStatements(expected.migration);

    expect(statements).toHaveLength(1);
    const [index] = statements;
    expect(index.name).toBe(expected.name);
    expect(index.table).toBe("session_detail");
    expect(index.method).toBe("btree");
    expect(index.unique).toBe(false);
    expect(index.keys.join(", ")).toBe(expected.keys);
    expect(index.predicate).toBe(expected.predicate);
  });

  it("builds concurrently, and without IF NOT EXISTS", () => {
    const [index] = scanCreateIndexStatements(expected.migration);

    expect(index.concurrently).toBe(true);
    expect(index.ifNotExists).toBe(false);
  });

  it("keeps the file to a bare statement Prisma will not wrap in a transaction", () => {
    expect(
      migrationDdl(expected.migration).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("is registered as skippable on preview, under the name it ships under", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      expected.migration
    );
  });

  it("names an index Postgres will not silently truncate", () => {
    expect(expected.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });
});
