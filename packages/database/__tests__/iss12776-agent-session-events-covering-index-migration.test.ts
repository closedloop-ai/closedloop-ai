import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  indexNamed,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseIndexes,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME =
  "20261021150000_iss12776_agent_session_events_covering_index";

const INDEX_NAME = "agent_session_events_session_time_cover_idx";

const ORDERED_KEYS = [
  "agent_session_id",
  "event_created_at",
  "event_type",
  "tool_name",
];

describe(`${MIGRATION_NAME} migration DDL`, () => {
  it("creates exactly one index", () => {
    expect(
      migrationDdl(MIGRATION_NAME).match(ANY_CREATE_INDEX_G) ?? []
    ).toHaveLength(1);
    expect(parseIndexes(MIGRATION_NAME)).toHaveLength(1);
  });

  it("covers the per-session event range with the grouped columns", () => {
    const index = indexNamed(MIGRATION_NAME, INDEX_NAME);

    expect(index.table).toBe("agent_session_events");
    expect(index.keys).toEqual(ORDERED_KEYS);
    expect(index.method).toBe("btree");
    expect(index.predicate).toBeNull();
  });

  it("builds CONCURRENTLY without IF NOT EXISTS", () => {
    const index = indexNamed(MIGRATION_NAME, INDEX_NAME);

    expect(index.concurrently).toBe(true);
    expect(index.ifNotExists).toBe(false);
  });

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(
      migrationDdl(MIGRATION_NAME).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("keeps the index name inside Postgres' identifier limit", () => {
    expect(INDEX_NAME.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });
});
