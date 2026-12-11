import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  ANY_CREATE_INDEX_G,
  migrationDdl,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const migration =
  "20261112210558_iss14053_token_events_first_source_record_id_idx";
const indexName = "agent_session_token_events_first_source_record_id_idx";

describe("token event first source record id index (ISS-14053)", () => {
  it("hashes the first source record id of an available identity", () => {
    const [index, ...others] = scanCreateIndexStatements(migration);
    expect(others).toEqual([]);
    expect(index).toMatchObject({
      name: indexName,
      table: "agent_session_token_events",
      method: "hash",
      keys: ["((source_identity -> 'sourceRecordIds') ->> 0)"],
      predicate: "(source_identity ->> 'availability') = 'available'",
      unique: false,
    });
    expect(migrationDdl(migration).match(ANY_CREATE_INDEX_G)).toHaveLength(1);
  });

  it("builds concurrently without accepting an invalid prior index or a transaction wrapper", () => {
    const [index] = scanCreateIndexStatements(migration);
    expect(index).toMatchObject({ concurrently: true, ifNotExists: false });
    expect(
      migrationDdl(migration).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("is skipped on preview schemas like every perf-only concurrent index", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(migration);
  });
});
