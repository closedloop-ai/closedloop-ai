import { ArtifactType, Prisma } from "@repo/database";
import { branchSelectedPullRequestLateralSql } from "@/app/branches/branch-associated-pull-request-sql";
import {
  branchLocChangeSumSql,
  branchLocEnrichedExistsSql,
} from "@/app/branches/branch-contribution-sql";
import {
  branchListFileChangeTotalsLateralSql,
  branchListResolvedLocSql,
  branchListStatusSql,
} from "@/app/branches/branch-list-sql/branch-list-dimension-sql";
import {
  type StoredValue,
  StoredValueFanOut,
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

export const pullRequestAndChangesStoredValue: StoredValue = {
  key: StoredValueKey.PullRequestAndChanges,
  target: {
    table: "branch_detail",
    keyColumn: "artifact_id",
    keyType: "uuid",
  },
  columns: [
    "list_pull_request_detail_id",
    "associated_pull_request_count",
    "list_pull_request_observed",
    "list_status",
    "loc_additions",
    "loc_deletions",
    "loc_files_changed",
    "loc_cache_additions",
    "loc_cache_deletions",
    "file_change_raw_total",
  ],
  derivationVersion: 2,
  batchSize: 50,
  inputs: [
    {
      table: "branch_detail",
      pairColumns: ["artifact_id"],
      orgExpr: "organization_id",
      columns: [
        "artifact_id",
        "file_cache_capped",
        "file_cache_head_sha",
        "head_sha",
        "organization_id",
        "repository_full_name",
        "repository_id",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "artifacts",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: ["id", "status"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: `CASE WHEN type = '${ArtifactType.BRANCH}' THEN id END`,
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "pull_request_detail",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        "additions",
        "branch_artifact_id",
        "changed_files",
        "closed_at",
        "deletions",
        "github_created_at",
        "html_url",
        "id",
        "is_draft",
        "last_verified_at",
        "merged_at",
        "number",
        "pr_state",
        "repository_full_name",
        "repository_id",
        "review_decision",
        "title",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "branch_artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "branch_file_changes",
      pairColumns: ["id"],
      orgExpr: null,
      columns: ["additions", "branch_artifact_id", "deletions", "head_sha"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "branch_artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "github_installation_repositories",
      pairColumns: ["id"],
      orgExpr: null,
      columns: ["full_name", "github_repo_id", "id", "installation_id"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Repository,
          expr: "id",
          fanOut: StoredValueFanOut.Repository,
        },
        {
          kind: StoredValueSubjectKind.PullRequestRepository,
          expr: "id",
          fanOut: StoredValueFanOut.Repository,
        },
      ],
    },
    {
      table: "github_installations",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: ["id", "organization_id"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Organization,
          expr: "organization_id",
          fanOut: StoredValueFanOut.Organization,
          reason: "ownership gate",
        },
      ],
    },
  ],
  recomputeSql(organizationId, targetIds) {
    const loc = branchListResolvedLocSql();
    return Prisma.sql`
      SELECT b.artifact_id::text AS target_id,
             selected_pull_request.id AS list_pull_request_detail_id,
             selected_pull_request.associated_count AS associated_pull_request_count,
             selected_pull_request.observed AS list_pull_request_observed,
             ${branchListStatusSql()} AS list_status,
             ${loc.additions} AS loc_additions,
             ${loc.deletions} AS loc_deletions,
             ${loc.filesChanged} AS loc_files_changed,
             ${loc.cacheAdditions} AS loc_cache_additions,
             ${loc.cacheDeletions} AS loc_cache_deletions,
             CASE
               WHEN ${branchLocEnrichedExistsSql()} THEN ${branchLocChangeSumSql()}::int
             END AS file_change_raw_total
      FROM branch_detail b
      CROSS JOIN LATERAL (
        SELECT b.artifact_id AS id,
               b.organization_id AS organization_id,
               artifact.status AS status
        FROM artifacts artifact
        WHERE artifact.id = b.artifact_id
      ) a
      LEFT JOIN LATERAL (${branchSelectedPullRequestLateralSql()})
        selected_pull_request ON TRUE
      LEFT JOIN pull_request_detail selected_pull_request_row
        ON selected_pull_request_row.id = selected_pull_request.id
      ${branchListFileChangeTotalsLateralSql()}
      WHERE b.organization_id = ${organizationId}::uuid
        AND b.artifact_id = ANY (${[...targetIds]}::uuid[])
    `;
  },
};
