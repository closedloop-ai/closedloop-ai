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

const MIGRATION_NAME = "20260830120000_iss8496_artifact_cascade_fk_indexes";

const CASCADE_INDEXES = [
  {
    constraint: "artifacts_project_id_fkey",
    index: "artifacts_project_id_idx",
    table: "artifacts",
    column: "project_id",
  },
  {
    constraint: "artifact_activity_events_artifact_id_fkey",
    index: "artifact_activity_events_artifact_id_idx",
    table: "artifact_activity_events",
    column: "artifact_id",
  },
  {
    constraint: "comment_threads_artifact_id_fkey",
    index: "comment_threads_artifact_id_idx",
    table: "comment_threads",
    column: "artifact_id",
  },
  {
    constraint: "artifact_links_target_id_fkey",
    index: "artifact_links_target_id_idx",
    table: "artifact_links",
    column: "target_id",
  },
  {
    constraint: "delivery_point_artifacts_artifact_id_fkey",
    index: "delivery_point_artifacts_artifact_id_idx",
    table: "delivery_point_artifacts",
    column: "artifact_id",
  },
  {
    constraint: "delivery_points_branch_artifact_id_fkey",
    index: "delivery_points_branch_artifact_id_idx",
    table: "delivery_points",
    column: "branch_artifact_id",
  },
  {
    constraint: "monitored_activity_quarantine_session_fkey",
    index: "monitored_activity_quarantine_session_artifact_idx",
    table: "monitored_session_activity_quarantine",
    column: "session_artifact_id",
  },
  {
    constraint: "delivery_points_pull_request_detail_id_fkey",
    index: "delivery_points_pull_request_detail_id_idx",
    table: "delivery_points",
    column: "pull_request_detail_id",
  },
  {
    constraint: "github_comment_thread_projections_branch_artifact_id_fkey",
    index: "github_comment_thread_projections_branch_artifact_id_idx",
    table: "github_comment_thread_projections",
    column: "branch_artifact_id",
  },
  {
    constraint: "fk_aci_part",
    index: "agent_component_invocations_part_id_idx",
    table: "agent_component_invocations",
    column: "part_id",
  },
] as const;

const ANY_DROP_RE = /\bDROP\b/i;
const ANY_ALTER_RE = /\bALTER\b/i;

const ddl = () => migrationDdl(MIGRATION_NAME);

describe(`${MIGRATION_NAME} migration DDL`, () => {
  it("creates exactly the ten cascade indexes and nothing else", () => {
    expect(ddl().match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(
      CASCADE_INDEXES.length
    );
    expect(parseIndexes(MIGRATION_NAME)).toHaveLength(CASCADE_INDEXES.length);
  });

  it("drops and alters nothing", () => {
    expect(ddl()).not.toMatch(ANY_DROP_RE);
    expect(ddl()).not.toMatch(ANY_ALTER_RE);
  });

  it.each(CASCADE_INDEXES)(
    "serves $constraint from an index whose ONLY key is $column",
    ({ index, table, column }) => {
      const parsed = indexNamed(MIGRATION_NAME, index);

      expect(parsed.table).toBe(table);
      expect(parsed.keys).toEqual([column]);
      expect(parsed.method).toBe("btree");
      expect(parsed.predicate).toBeNull();
    }
  );

  it.each(CASCADE_INDEXES)(
    "builds $index CONCURRENTLY so the apply takes no write lock",
    ({ index }) => {
      expect(indexNamed(MIGRATION_NAME, index).concurrently).toBe(true);
    }
  );

  it.each(CASCADE_INDEXES)(
    "omits IF NOT EXISTS on $index so a retry after a cancelled build fails closed",
    ({ index }) => {
      expect(indexNamed(MIGRATION_NAME, index).ifNotExists).toBe(false);
    }
  );

  it.each(CASCADE_INDEXES)(
    "keeps $index inside Postgres' identifier limit",
    ({ index }) => {
      expect(index.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
      expect(indexNamed(MIGRATION_NAME, index).name).toBe(index);
    }
  );

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(ddl().match(TRANSACTION_WRAP_TRIGGER_G)).toBeNull();
  });

  it("is registered as preview-skippable under the name it actually ships under", () => {
    expect(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS).toContain(
      MIGRATION_NAME
    );
  });
});
