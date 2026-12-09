import { describe, expect, it } from "vitest";
import {
  MAX_IDENTIFIER_LENGTH,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME =
  "20260829174802_iss8463_pull_request_verification_stamp_backfill";
const TABLE = "pull_request_verification_stamp_backfill";

const RUN_INDEX = "pr_verification_stamp_backfill_run_idx";
const DETAIL_INDEX = "pr_verification_stamp_backfill_detail_idx";
const DETAIL_FK =
  "pull_request_verification_stamp_backfill_pull_request_deta_fkey";
const ORGANIZATION_FK =
  "pull_request_verification_stamp_backfill_organization_id_fkey";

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
    ).toEqual([DETAIL_INDEX, RUN_INDEX].sort());
  });

  it("indexes the revert path on run id AND the open/closed flag", () => {
    const index = indexNamed(RUN_INDEX);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["run_id", "reverted_at"]);
  });

  it("indexes the detail id, which is how a row's capture is found", () => {
    const index = indexNamed(DETAIL_INDEX);
    expect(index.table).toBe(TABLE);
    expect(index.keys).toEqual(["pull_request_detail_id"]);
  });

  it("declares neither index UNIQUE", () => {
    for (const index of indexes()) {
      expect(index.unique).toBe(false);
    }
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
    ).toEqual([DETAIL_FK, ORGANIZATION_FK].sort());
  });

  it("cascades the detail delete so a pre-image cannot outlive its subject", () => {
    const detail = foreignKeyNamed(DETAIL_FK);
    expect(detail.table).toBe(TABLE);
    expect(detail.columns).toBe('"pull_request_detail_id"');
    expect(detail.referencedTable).toBe("pull_request_detail");
    expect(detail.referencedColumns).toBe('"id"');
    expect(detail.actions).toContain("ON DELETE CASCADE");
  });

  it("cascades an organization delete so no capture outlives its tenant", () => {
    const organization = foreignKeyNamed(ORGANIZATION_FK);
    expect(organization.table).toBe(TABLE);
    expect(organization.columns).toBe('"organization_id"');
    expect(organization.referencedTable).toBe("organizations");
    expect(organization.actions).toContain("ON DELETE CASCADE");
  });

  it("keeps every foreign-key name inside PostgreSQL's identifier limit", () => {
    for (const key of foreignKeys()) {
      expect(key.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    }
  });
});
