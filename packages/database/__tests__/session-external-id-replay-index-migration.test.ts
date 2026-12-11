import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  indexNamed,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseIndexes,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20261006150000_session_external_id_replay_index";
const INDEX_NAME = "session_detail_external_session_id_idx";

const ddl = () => migrationDdl(MIGRATION_NAME);

describe("historical invocation session lookup index", () => {
  it("indexes the external session ID independently of the original compute target", () => {
    const index = indexNamed(MIGRATION_NAME, INDEX_NAME);
    expect(index.table).toBe("session_detail");
    expect(index.keys).toEqual(["external_session_id"]);
    expect(index.predicate).toBeNull();
  });

  it("builds concurrently, so session ingest keeps writing", () => {
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).concurrently).toBe(true);
  });

  it("omits IF NOT EXISTS so a retry after a cancelled build fails closed", () => {
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).ifNotExists).toBe(false);
  });

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(ddl().match(TRANSACTION_WRAP_TRIGGER_G)).toBeNull();
  });

  it("carries exactly one statement, and the parser reads it", () => {
    expect(ddl().match(ANY_CREATE_INDEX_G)).toHaveLength(1);
    expect(parseIndexes(MIGRATION_NAME)).toHaveLength(1);
  });

  it("keeps the index name inside Postgres' identifier limit", () => {
    expect(INDEX_NAME.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).name).toBe(INDEX_NAME);
  });
});
