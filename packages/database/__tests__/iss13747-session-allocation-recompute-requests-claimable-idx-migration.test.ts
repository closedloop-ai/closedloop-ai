import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const INDEX_MIGRATION =
  "20261112060000_iss13747_session_allocation_recompute_requests_claimable_idx";

const INDEX = "session_allocation_recompute_requests_claimable_idx";

describe(`${INDEX_MIGRATION} migration DDL`, () => {
  it("indexes the claim's order over the requests it can take, without the parked ones", () => {
    const [index, ...rest] = scanCreateIndexStatements(INDEX_MIGRATION);

    expect(rest).toEqual([]);
    expect(index?.name).toBe(INDEX);
    expect(index?.table).toBe("session_allocation_recompute_requests");
    expect(index?.keys).toEqual(["next_attempt_at", "session_artifact_id"]);
    expect(index?.predicate).toBe(
      `"last_error_code" IS DISTINCT FROM 'statement_timeout'`
    );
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
