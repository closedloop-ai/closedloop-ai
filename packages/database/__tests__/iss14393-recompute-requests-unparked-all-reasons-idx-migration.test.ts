import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const INDEX_MIGRATION =
  "20261201120000_iss14393_recompute_requests_unparked_all_reasons_idx";
const DROP_MIGRATION = "20261201120100_iss14393_drop_two_reason_unparked_idx";

/** A pin: a rename must change this file and the `map:` in schema.prisma. */
const INDEX = "session_allocation_recompute_requests_unparked_all_idx";
const SUPERSEDED_INDEX = "session_allocation_recompute_requests_unparked_idx";

/**
 * Spelled out rather than built from a loop, so a park reason added to
 * `PARKING_ERROR_CODES` without a migration fails here with the term it is
 * missing. The owning list is `PARKING_ERROR_CODES` in
 * `apps/api/app/agent-sessions/service/attribution/session-allocation-recompute-queue.ts`;
 * every claim predicate derives from it, and this index re-declares it in SQL.
 */
const PARK_REASON_TERMS = [
  `"last_error_code" IS DISTINCT FROM 'statement_timeout'`,
  `"last_error_code" IS DISTINCT FROM 'abandoned'`,
  `"last_error_code" IS DISTINCT FROM 'ambiguous_source'`,
  `"last_error_code" IS DISTINCT FROM 'not_reconciled'`,
];

describe(`${INDEX_MIGRATION} migration DDL`, () => {
  it("indexes the claim's order over requests parked under no reason", () => {
    const [index, ...rest] = scanCreateIndexStatements(INDEX_MIGRATION);

    expect(rest).toEqual([]);
    expect(index?.name).toBe(INDEX);
    expect(index?.table).toBe("session_allocation_recompute_requests");
    expect(index?.keys).toEqual(["next_attempt_at", "session_artifact_id"]);
    expect(index?.predicate).toBe(PARK_REASON_TERMS.join(" AND "));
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

  it("drops the two-reason index it replaces, and only after creating this one", () => {
    const drop = migrationDdl(DROP_MIGRATION);

    expect(drop).toContain(
      `DROP INDEX CONCURRENTLY IF EXISTS "${SUPERSEDED_INDEX}"`
    );
    expect(drop).not.toContain(INDEX);
    expect(DROP_MIGRATION > INDEX_MIGRATION).toBe(true);
    expect(migrationDdl(INDEX_MIGRATION)).not.toContain("DROP INDEX");
  });

  it("is skipped on preview schemas like every perf-only concurrent index", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      INDEX_MIGRATION
    );
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      DROP_MIGRATION
    );
  });
});
