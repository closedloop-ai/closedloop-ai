import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  ANY_CREATE_INDEX_G,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const TABLE_MIGRATION =
  "20261103213000_iss13664_session_allocation_recompute_requests";
const INDEX_MIGRATION =
  "20261103213100_iss13664_session_allocation_recompute_requests_due_idx";

const INDEX = "session_allocation_recompute_requests_next_attempt_at_idx";

describe(`${INDEX_MIGRATION} migration DDL`, () => {
  it("indexes the claim's due-time order", () => {
    const [index, ...rest] = scanCreateIndexStatements(INDEX_MIGRATION);

    expect(rest).toEqual([]);
    expect(index?.name).toBe(INDEX);
    expect(index?.table).toBe("session_allocation_recompute_requests");
    expect(index?.keys).toEqual(["next_attempt_at"]);
    expect(index?.unique).toBe(false);
  });

  it("builds concurrently, without IF NOT EXISTS, outside a transaction", () => {
    const [index] = scanCreateIndexStatements(INDEX_MIGRATION);

    expect(index?.concurrently).toBe(true);
    expect(index?.ifNotExists).toBe(false);
    expect(
      migrationDdl(INDEX_MIGRATION).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
    expect(INDEX.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });

  it("is skipped on preview schemas like every perf-only concurrent index", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      INDEX_MIGRATION
    );
  });
});

describe(`${TABLE_MIGRATION} migration DDL`, () => {
  it("cascades a request off its organization and its session", () => {
    const keys = parseForeignKeys(TABLE_MIGRATION).map((key) => ({
      columns: key.columns,
      referenced: `${key.referencedTable}(${key.referencedColumns})`,
      onDelete: key.actions.includes("ON DELETE CASCADE"),
    }));

    expect(keys).toEqual([
      {
        columns: '"organization_id"',
        referenced: 'organizations("id")',
        onDelete: true,
      },
      {
        columns: '"session_artifact_id"',
        referenced: 'session_detail("artifact_id")',
        onDelete: true,
      },
    ]);
  });

  it("leaves the table's own migration free of index DDL", () => {
    expect(migrationDdl(TABLE_MIGRATION).match(ANY_CREATE_INDEX_G)).toBeNull();
  });
});
