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
  "20260826211706_iss7476_observed_repository_due_rotation_index";

const INDEX_NAME = "github_observed_repository_due_rotation_idx";

const TABLE = "github_observed_repository";

const ORDERED_KEYS = ["last_verification_attempt_at", "id"];

const PARTIAL_STATES = ["pending", "denied"];

const ddl = () => migrationDdl(MIGRATION_NAME);

describe(`${MIGRATION_NAME} migration DDL`, () => {
  it("creates exactly one index and nothing else", () => {
    expect(ddl().match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(1);
    expect(parseIndexes(MIGRATION_NAME)).toHaveLength(1);
  });

  it("indexes the due-row read on the right table, attempt-time leading", () => {
    const index = indexNamed(MIGRATION_NAME, INDEX_NAME);

    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(ORDERED_KEYS);
    expect(index.method).toBe("btree");
  });

  it("stays PARTIAL on exactly the non-terminal states", () => {
    const predicate = indexNamed(MIGRATION_NAME, INDEX_NAME).predicate;

    expect(predicate).not.toBeNull();
    for (const state of PARTIAL_STATES) {
      expect(predicate).toContain(`'${state}'`);
    }
    expect(predicate).not.toContain("'verified'");
    expect(predicate).toContain("verification_state");
  });

  it("builds CONCURRENTLY so the apply takes no write lock", () => {
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).concurrently).toBe(true);
  });

  it("omits IF NOT EXISTS so a retry after a cancelled build fails closed", () => {
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).ifNotExists).toBe(false);
  });

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(ddl().match(TRANSACTION_WRAP_TRIGGER_G)).toBeNull();
  });

  it("keeps the index name inside Postgres' identifier limit", () => {
    expect(INDEX_NAME.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    expect(indexNamed(MIGRATION_NAME, INDEX_NAME).name).toBe(INDEX_NAME);
  });
});
