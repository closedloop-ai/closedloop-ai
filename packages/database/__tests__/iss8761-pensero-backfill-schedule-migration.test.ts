import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20260903010000_iss8761_pensero_backfill_schedule";
const DAYS_TABLE = "pensero_backfill_days";
const CURSORS_TABLE = "pensero_backfill_cursors";

const DAYS_UNIQUE_INDEX = "pensero_backfill_days_organization_id_day_key";
const CURSORS_UNIQUE_INDEX = "pensero_backfill_cursors_organization_id_key";
const DAYS_FOREIGN_KEY = "pensero_backfill_days_organization_id_fkey";
const CURSORS_FOREIGN_KEY = "pensero_backfill_cursors_organization_id_fkey";
const SCOPE_COLUMN = "organization_id";
const DAY_COLUMN = "day";

const indexes = () => scanCreateIndexStatements(MIGRATION_NAME);
const foreignKeys = () => parseForeignKeys(MIGRATION_NAME);

function indexNamedOrThrow(name: string) {
  const found = indexes().find((index) => index.name === name);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no CREATE INDEX statement named "${name}" was parsed from migration.sql`
    );
  }
  return found;
}

function foreignKeyNamedOrThrow(name: string) {
  const found = foreignKeys().find((key) => key.name === name);
  if (!found) {
    throw new Error(
      `${MIGRATION_NAME}: no FOREIGN KEY constraint named "${name}" was parsed from migration.sql`
    );
  }
  return found;
}

describe(`${MIGRATION_NAME} index DDL`, () => {
  it("creates exactly these two indexes and nothing else", () => {
    expect(
      indexes()
        .map((index) => index.name)
        .sort()
    ).toEqual([CURSORS_UNIQUE_INDEX, DAYS_UNIQUE_INDEX].sort());
    expect(
      migrationDdl(MIGRATION_NAME).match(ANY_CREATE_INDEX_G) ?? []
    ).toHaveLength(2);
  });

  it("keys the ledger on (organization, day), in that column order", () => {
    const index = indexNamedOrThrow(DAYS_UNIQUE_INDEX);

    expect(index.table).toBe(DAYS_TABLE);
    expect(index.keys).toEqual([SCOPE_COLUMN, DAY_COLUMN]);
  });

  it("keys the cursor table on the organization alone", () => {
    const index = indexNamedOrThrow(CURSORS_UNIQUE_INDEX);

    expect(index.table).toBe(CURSORS_TABLE);
    expect(index.keys).toEqual([SCOPE_COLUMN]);
  });

  it("makes both UNIQUE, which is what gives each upsert an ON CONFLICT arbiter", () => {
    expect(indexNamedOrThrow(DAYS_UNIQUE_INDEX).unique).toBe(true);
    expect(indexNamedOrThrow(CURSORS_UNIQUE_INDEX).unique).toBe(true);
  });

  it("builds both with IF NOT EXISTS, as the index-lock exception requires", () => {
    for (const name of [DAYS_UNIQUE_INDEX, CURSORS_UNIQUE_INDEX]) {
      expect(indexNamedOrThrow(name).ifNotExists).toBe(true);
      expect(indexNamedOrThrow(name).concurrently).toBe(false);
    }
  });

  it("keeps both index names inside PostgreSQL's identifier limit", () => {
    for (const name of [DAYS_UNIQUE_INDEX, CURSORS_UNIQUE_INDEX]) {
      expect(indexNamedOrThrow(name).name.length).toBeLessThanOrEqual(
        MAX_IDENTIFIER_LENGTH
      );
    }
  });
});

describe(`${MIGRATION_NAME} foreign key DDL`, () => {
  it("adds exactly two foreign keys, both to organizations", () => {
    expect(foreignKeys()).toHaveLength(2);

    const days = foreignKeyNamedOrThrow(DAYS_FOREIGN_KEY);
    expect(days.table).toBe(DAYS_TABLE);
    expect(days.columns).toBe(`"${SCOPE_COLUMN}"`);
    expect(days.referencedTable).toBe("organizations");
    expect(days.referencedColumns).toBe('"id"');

    const cursors = foreignKeyNamedOrThrow(CURSORS_FOREIGN_KEY);
    expect(cursors.table).toBe(CURSORS_TABLE);
    expect(cursors.columns).toBe(`"${SCOPE_COLUMN}"`);
    expect(cursors.referencedTable).toBe("organizations");
    expect(cursors.referencedColumns).toBe('"id"');
  });

  it("cascades both deletes so a removed org leaves no live backfill schedule", () => {
    expect(foreignKeyNamedOrThrow(DAYS_FOREIGN_KEY).actions).toContain(
      "ON DELETE CASCADE"
    );
    expect(foreignKeyNamedOrThrow(CURSORS_FOREIGN_KEY).actions).toContain(
      "ON DELETE CASCADE"
    );
  });

  it("keeps both foreign-key names inside PostgreSQL's identifier limit", () => {
    for (const name of [DAYS_FOREIGN_KEY, CURSORS_FOREIGN_KEY]) {
      expect(foreignKeyNamedOrThrow(name).name.length).toBeLessThanOrEqual(
        MAX_IDENTIFIER_LENGTH
      );
    }
  });
});
