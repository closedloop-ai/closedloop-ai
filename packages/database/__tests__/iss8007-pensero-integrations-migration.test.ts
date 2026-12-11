import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20260826120000_iss8007_pensero_integrations";
const TABLE = "pensero_integrations";

const UNIQUE_INDEX_NAME = "pensero_integrations_organization_id_key";
const FOREIGN_KEY_NAME = "pensero_integrations_organization_id_fkey";
const SCOPE_COLUMN = "organization_id";

const indexes = () => scanCreateIndexStatements(MIGRATION_NAME);
const foreignKeys = () => parseForeignKeys(MIGRATION_NAME);

function uniqueIndex() {
  const found = indexes().find((index) => index.name === UNIQUE_INDEX_NAME);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no CREATE INDEX statement named "${UNIQUE_INDEX_NAME}" was parsed from migration.sql`
    );
  }
  return found;
}

describe(`${MIGRATION_NAME} index DDL`, () => {
  it("creates exactly one index and nothing else", () => {
    expect(indexes().map((index) => index.name)).toEqual([UNIQUE_INDEX_NAME]);
    expect(
      migrationDdl(MIGRATION_NAME).match(ANY_CREATE_INDEX_G) ?? []
    ).toHaveLength(1);
  });

  it("indexes the org scope on the credential table", () => {
    const index = uniqueIndex();

    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual([SCOPE_COLUMN]);
  });

  it("is UNIQUE, which is what gives the upsert an ON CONFLICT arbiter", () => {
    expect(uniqueIndex().unique).toBe(true);
  });

  it("is an IF NOT EXISTS build, as the index-lock exception requires", () => {
    expect(uniqueIndex().ifNotExists).toBe(true);
    expect(uniqueIndex().concurrently).toBe(false);
  });

  it("keeps the index name inside PostgreSQL's identifier limit", () => {
    expect(uniqueIndex().name.length).toBeLessThanOrEqual(
      MAX_IDENTIFIER_LENGTH
    );
  });
});

describe(`${MIGRATION_NAME} foreign key DDL`, () => {
  it("adds exactly one foreign key, from the credential table to organizations", () => {
    expect(foreignKeys()).toHaveLength(1);

    const [parsed] = foreignKeys();
    expect(parsed.table).toBe(TABLE);
    expect(parsed.name).toBe(FOREIGN_KEY_NAME);
    expect(parsed.columns).toBe(`"${SCOPE_COLUMN}"`);
    expect(parsed.referencedTable).toBe("organizations");
    expect(parsed.referencedColumns).toBe('"id"');
  });

  it("cascades the delete so a removed org leaves no live encrypted credential", () => {
    expect(foreignKeys()[0]?.actions).toContain("ON DELETE CASCADE");
  });

  it("keeps the foreign-key name inside PostgreSQL's identifier limit", () => {
    expect(foreignKeys()[0]?.name.length).toBeLessThanOrEqual(
      MAX_IDENTIFIER_LENGTH
    );
  });
});
