import { describe, expect, it } from "vitest";
import {
  MAX_IDENTIFIER_LENGTH,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20260902144605_iss8375_onboarding_attempts";
const TABLE = "onboarding_attempts";

const RUN_IDENTITY_KEY = "onboarding_attempts_user_id_organization_id_key";
const ORGANIZATION_INDEX = "onboarding_attempts_organization_id_idx";
const USER_FOREIGN_KEY = "onboarding_attempts_user_id_fkey";
const ORGANIZATION_FOREIGN_KEY = "onboarding_attempts_organization_id_fkey";

const indexes = () => scanCreateIndexStatements(MIGRATION_NAME);
const foreignKeys = () => parseForeignKeys(MIGRATION_NAME);

function indexNamed(name: string) {
  const found = indexes().find((index) => index.name === name);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no CREATE INDEX statement named "${name}" was parsed from migration.sql`
    );
  }
  return found;
}

function foreignKeyNamed(name: string) {
  const found = foreignKeys().find((key) => key.name === name);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no foreign key named "${name}" was parsed from migration.sql`
    );
  }
  return found;
}

describe(`${MIGRATION_NAME} index DDL`, () => {
  it("creates exactly the two indexes this table declares", () => {
    expect(
      indexes()
        .map((index) => index.name)
        .sort()
    ).toEqual([ORGANIZATION_INDEX, RUN_IDENTITY_KEY].sort());
  });

  it("makes (user_id, organization_id) the UNIQUE compare-and-swap identity", () => {
    const index = indexNamed(RUN_IDENTITY_KEY);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["user_id", "organization_id"]);
    expect(index.unique).toBe(true);
    expect(index.predicate).toBeNull();
  });

  it("indexes organization_id, which the unique above cannot seek on", () => {
    const index = indexNamed(ORGANIZATION_INDEX);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["organization_id"]);
    expect(index.unique).toBe(false);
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

describe(`${MIGRATION_NAME} foreign key DDL`, () => {
  it("adds exactly the two foreign keys this table declares", () => {
    expect(
      foreignKeys()
        .map((key) => key.name)
        .sort()
    ).toEqual([ORGANIZATION_FOREIGN_KEY, USER_FOREIGN_KEY].sort());
  });

  it("cascades a user delete so no run outlives the person it describes", () => {
    const key = foreignKeyNamed(USER_FOREIGN_KEY);
    expect(key.table).toBe(TABLE);
    expect(key.referencedTable).toBe("users");
    expect(key.columns).toBe('"user_id"');
    expect(key.actions).toContain("ON DELETE CASCADE");
  });

  it("cascades an organization delete so no run outlives its tenant", () => {
    const key = foreignKeyNamed(ORGANIZATION_FOREIGN_KEY);
    expect(key.table).toBe(TABLE);
    expect(key.referencedTable).toBe("organizations");
    expect(key.columns).toBe('"organization_id"');
    expect(key.actions).toContain("ON DELETE CASCADE");
  });
});
