import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const DROPS = [
  ["20261104143200_iss13409_drop_artifacts_org_id_idx", "artifacts_org_id_idx"],
  [
    "20261104143300_iss13409_drop_artifacts_org_project_type_idx",
    "artifacts_organization_id_project_id_type_idx",
  ],
  [
    "20261104143400_iss13409_drop_artifacts_org_assignee_idx",
    "artifacts_organization_id_assignee_id_idx",
  ],
  [
    "20261104143500_iss13409_drop_artifacts_org_assignee_created_idx",
    "artifacts_org_assignee_created_id_idx",
  ],
] as const;

const WHITESPACE_G = /\s+/g;

function statements(migration: string): string[] {
  return migrationDdl(migration)
    .split(";")
    .map((statement) => statement.replaceAll(WHITESPACE_G, " ").trim())
    .filter((statement) => statement.length > 0);
}

describe("ISS-13409 artifacts index drops", () => {
  it.each(DROPS)(
    "%s drops only %s, concurrently and idempotently",
    (migration, index) => {
      expect(statements(migration)).toEqual([
        `DROP INDEX CONCURRENTLY IF EXISTS "${index}"`,
      ]);
    }
  );
});
