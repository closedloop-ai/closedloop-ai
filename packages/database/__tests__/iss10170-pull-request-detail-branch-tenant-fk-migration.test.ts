import { describe, expect, it } from "vitest";
import { PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const UNIQUE_MIGRATION = "20260915180000_iss10170_artifacts_org_id_unique";
const FK_MIGRATION =
  "20260915180100_iss10170_pull_request_detail_branch_tenant_fk";
const FK_NAME = "pull_request_detail_branch_artifact_tenant_fkey";
const UNIQUE_INDEX_NAME = "artifacts_org_id_key";
const VALIDATE_STATEMENT_RE =
  /ALTER\s+TABLE\s+"pull_request_detail"\s+VALIDATE\s+CONSTRAINT\s+"pull_request_detail_branch_artifact_tenant_fkey"/i;
const NOT_VALID_RE = /\bNOT\s+VALID\b/i;

describe("ISS-10170 artifacts (organization_id, id) unique", () => {
  const indexes = () => scanCreateIndexStatements(UNIQUE_MIGRATION);

  it("builds ONE unique index keyed org-then-id", () => {
    const built = indexes();
    expect(built).toHaveLength(1);
    expect(built[0].unique).toBe(true);
    expect(built[0].name).toBe(UNIQUE_INDEX_NAME);
    expect(built[0].table).toBe("artifacts");
    expect(built[0].keys).toEqual(["organization_id", "id"]);
  });

  it("builds CONCURRENTLY and without IF NOT EXISTS", () => {
    const [built] = indexes();
    expect(built.concurrently).toBe(true);
    expect(built.ifNotExists).toBe(false);
  });

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(
      migrationDdl(UNIQUE_MIGRATION).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("is registered as plain-built on preview, under the name it ships under", () => {
    expect(PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS).toContain(
      UNIQUE_MIGRATION
    );
  });
});

describe("ISS-10170 pull_request_detail tenant foreign key", () => {
  const foreignKeys = () => parseForeignKeys(FK_MIGRATION);

  it("adds ONE composite FK from the denormalized tenant to the branch artifact", () => {
    const added = foreignKeys();
    expect(added).toHaveLength(1);
    expect(added[0].name).toBe(FK_NAME);
    expect(added[0].table).toBe("pull_request_detail");
    expect(added[0].columns).toBe('"organization_id", "branch_artifact_id"');
    expect(added[0].referencedTable).toBe("artifacts");
    expect(added[0].referencedColumns).toBe('"organization_id", "id"');
  });

  it("cascades the delete, matching the single-column FK it refines", () => {
    expect(foreignKeys()[0].actions).toContain("ON DELETE CASCADE");
  });

  it("adds the constraint NOT VALID and then VALIDATEs it in the same migration", () => {
    const ddl = migrationDdl(FK_MIGRATION);
    expect(foreignKeys()[0].actions).toMatch(NOT_VALID_RE);
    expect(ddl).toMatch(VALIDATE_STATEMENT_RE);
  });

  it("builds no index, so it is not a preview CONCURRENTLY migration", () => {
    expect(scanCreateIndexStatements(FK_MIGRATION)).toEqual([]);
  });
});
