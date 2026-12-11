import { describe, expect, it } from "vitest";
import {
  MAX_IDENTIFIER_LENGTH,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME = "20260828120000_iss8399_delivery_points";
const POINTS_TABLE = "delivery_points";
const ASSOCIATIONS_TABLE = "delivery_point_artifacts";

const IDEMPOTENCY_KEY = "delivery_points_org_provider_item_key";
const DELIVERED_INDEX = "delivery_points_org_provider_delivered_idx";
const BRANCH_INDEX = "delivery_points_org_provider_branch_idx";
const INTERACTION_INDEX = "delivery_points_org_provider_interaction_idx";
const ASSOCIATION_INDEX = "delivery_point_artifacts_org_artifact_idx";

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
  it("creates exactly the five indexes this feature declares", () => {
    expect(
      indexes()
        .map((index) => index.name)
        .sort()
    ).toEqual(
      [
        ASSOCIATION_INDEX,
        BRANCH_INDEX,
        DELIVERED_INDEX,
        INTERACTION_INDEX,
        IDEMPOTENCY_KEY,
      ].sort()
    );
  });

  it("makes the provider row id the UNIQUE upsert arbiter", () => {
    const index = indexNamed(IDEMPOTENCY_KEY);
    expect(index.table).toBe(POINTS_TABLE);
    expect(index.keys).toEqual([
      "organization_id",
      "provider",
      "provider_item_id",
    ]);
    expect(index.unique).toBe(true);
  });

  it("indexes the interaction id, which is how a creator row resolves later", () => {
    expect(indexNamed(INTERACTION_INDEX).keys).toEqual([
      "organization_id",
      "provider",
      "provider_interaction_id",
    ]);
  });

  it("indexes the branch artifact, which is a matched PR's real identity", () => {
    expect(indexNamed(BRANCH_INDEX).keys).toEqual([
      "organization_id",
      "provider",
      "branch_artifact_id",
    ]);
  });

  it("indexes the backfill's own by-window re-read", () => {
    expect(indexNamed(DELIVERED_INDEX).keys).toEqual([
      "organization_id",
      "provider",
      "delivered_on",
    ]);
  });

  it("indexes the artifact side of the many-to-many association", () => {
    const index = indexNamed(ASSOCIATION_INDEX);
    expect(index.table).toBe(ASSOCIATIONS_TABLE);
    expect(index.keys).toEqual(["organization_id", "artifact_id"]);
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
  it("adds exactly the seven foreign keys this feature declares", () => {
    expect(
      foreignKeys()
        .map((key) => key.name)
        .sort()
    ).toEqual(
      [
        "delivery_point_artifacts_artifact_id_fkey",
        "delivery_point_artifacts_delivery_point_id_fkey",
        "delivery_point_artifacts_organization_id_fkey",
        "delivery_points_branch_artifact_id_fkey",
        "delivery_points_organization_id_fkey",
        "delivery_points_pull_request_detail_id_fkey",
        "delivery_points_user_id_fkey",
      ].sort()
    );
  });

  it("cascades an organization delete so no delivery row outlives its tenant", () => {
    expect(
      foreignKeyNamed("delivery_points_organization_id_fkey").actions
    ).toContain("ON DELETE CASCADE");
    expect(
      foreignKeyNamed("delivery_point_artifacts_organization_id_fkey").actions
    ).toContain("ON DELETE CASCADE");
  });

  it("cascades an association when its delivery point or artifact goes away", () => {
    expect(
      foreignKeyNamed("delivery_point_artifacts_delivery_point_id_fkey").actions
    ).toContain("ON DELETE CASCADE");
    expect(
      foreignKeyNamed("delivery_point_artifacts_artifact_id_fkey").actions
    ).toContain("ON DELETE CASCADE");
  });

  it("nulls the match references rather than deleting the measurement", () => {
    const detail = foreignKeyNamed(
      "delivery_points_pull_request_detail_id_fkey"
    );
    expect(detail.referencedTable).toBe("pull_request_detail");
    expect(detail.actions).toContain("ON DELETE SET NULL");

    const branch = foreignKeyNamed("delivery_points_branch_artifact_id_fkey");
    expect(branch.referencedTable).toBe("artifacts");
    expect(branch.actions).toContain("ON DELETE SET NULL");
  });

  it("nulls the bridged user rather than deleting their delivery history", () => {
    const user = foreignKeyNamed("delivery_points_user_id_fkey");
    expect(user.referencedTable).toBe("users");
    expect(user.actions).toContain("ON DELETE SET NULL");
  });

  it("keeps every foreign-key name inside PostgreSQL's identifier limit", () => {
    for (const key of foreignKeys()) {
      expect(key.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    }
  });
});
