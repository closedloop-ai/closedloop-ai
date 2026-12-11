import { describe, expect, it } from "vitest";
import {
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20260925195455_iss10966_desktop_bootstrap_codes";
const TABLE = "desktop_bootstrap_codes";

const SINGLE_USE_CODE_KEY = "desktop_bootstrap_codes_code_hash_key";
const EXPIRY_SWEEP_INDEX = "desktop_bootstrap_codes_expires_at_idx";

const indexes = () => scanCreateIndexStatements(MIGRATION_NAME);

function indexNamed(name: string) {
  const found = indexes().find((index) => index.name === name);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no CREATE INDEX statement named "${name}" was parsed from migration.sql`
    );
  }
  return found;
}

describe(`${MIGRATION_NAME} table DDL`, () => {
  it("carries clerk_user_id as its only identity, with no internal ownership columns", () => {
    const table = migrationDdl(MIGRATION_NAME)
      .split(";")
      .find((sql) => sql.includes(`CREATE TABLE "${TABLE}"`));
    expect(table).toBeDefined();
    expect(table).toContain('"clerk_user_id" TEXT NOT NULL');
    expect(table).not.toContain('"user_id"');
    expect(table).not.toContain('"organization_id"');
    expect(table).toContain('"redeemed_at" TIMESTAMP(3),');
    expect(table).toContain(`CONSTRAINT "${TABLE}_pkey" PRIMARY KEY ("id")`);
  });

  it("adds no foreign key, because there is no internal row to reference yet", () => {
    expect(parseForeignKeys(MIGRATION_NAME)).toEqual([]);
    const table = migrationDdl(MIGRATION_NAME)
      .split(";")
      .find((sql) => sql.includes(`CREATE TABLE "${TABLE}"`));
    expect(table).toBeDefined();
    expect(table).not.toContain("REFERENCES");
  });
});

describe(`${MIGRATION_NAME} index DDL`, () => {
  it("creates exactly the two indexes this table declares", () => {
    expect(
      indexes()
        .map((index) => index.name)
        .sort()
    ).toEqual([EXPIRY_SWEEP_INDEX, SINGLE_USE_CODE_KEY].sort());
  });

  it("makes code_hash UNIQUE, which is what makes a code single-use in storage", () => {
    const index = indexNamed(SINGLE_USE_CODE_KEY);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["code_hash"]);
    expect(index.unique).toBe(true);
    expect(index.predicate).toBeNull();
  });

  it("indexes expires_at, the access path the mint's eviction sweep uses", () => {
    const index = indexNamed(EXPIRY_SWEEP_INDEX);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["expires_at"]);
    expect(index.unique).toBe(false);
    expect(index.predicate).toBeNull();
  });

  it("builds every index IF NOT EXISTS, as the index-lock exception requires", () => {
    for (const index of indexes()) {
      expect(index.ifNotExists).toBe(true);
      expect(index.concurrently).toBe(false);
    }
  });

  it("keeps every index name inside PostgreSQL's identifier limit", () => {
    for (const index of indexes()) {
      expect(index.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    }
  });
});
