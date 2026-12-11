import { describe, expect, it } from "vitest";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "../scripts/preview-heavy-migrations-core.mjs";
import {
  ANY_CREATE_INDEX_G,
  indexNamed,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseIndexes,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const MIGRATION =
  "20261123210000_iss13964_branch_detail_org_last_activity_gate_idx";

const INDEX = "branch_detail_org_last_activity_gate_idx";

describe(`${MIGRATION} migration DDL`, () => {
  it("creates exactly one index and nothing else", () => {
    expect(
      migrationDdl(MIGRATION).match(ANY_CREATE_INDEX_G) ?? []
    ).toHaveLength(1);
    expect(parseIndexes(MIGRATION)).toHaveLength(1);
  });

  it("orders the organization ahead of last activity descending, then the artifact id", () => {
    const index = indexNamed(MIGRATION, INDEX);

    expect(index.table).toBe("branch_detail");
    expect(index.keys).toEqual([
      "organization_id",
      "last_activity_at DESC",
      "artifact_id",
    ]);
    expect(index.method).toBe("btree");
  });

  it("covers only the Branches that pass the stored Product gate", () => {
    expect(indexNamed(MIGRATION, INDEX).predicate).toBe(
      `"has_wrote_session" AND "verified_publication" AND "repository_authority_eligible"`
    );
  });

  it("builds concurrently, without IF NOT EXISTS, in bare statements", () => {
    const index = indexNamed(MIGRATION, INDEX);

    expect(index.concurrently).toBe(true);
    expect(index.ifNotExists).toBe(false);
    expect(
      migrationDdl(MIGRATION).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });

  it("is skipped on preview schemas like every perf-only concurrent index", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(MIGRATION);
  });

  it("names an index Postgres will not silently truncate", () => {
    expect(INDEX.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
  });
});
