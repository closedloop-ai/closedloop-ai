import { ArtifactType, Prisma } from "@repo/database";
import { canonicalBranchActivitySources } from "@/app/branches/branch-activity-canonical-read";
import {
  BranchCandidateActivity,
  branchCandidateActivityExpr,
  branchCandidateActivityJoinsSql,
} from "@/app/branches/branch-candidate-activity-sql";
import {
  type StoredValue,
  StoredValueFanOut,
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

export const lastActivityStoredValue: StoredValue = {
  key: StoredValueKey.LastActivity,
  target: {
    table: "branch_detail",
    keyColumn: "artifact_id",
    keyType: "uuid",
  },
  columns: ["last_activity_at"],
  derivationVersion: 1,
  batchSize: 100,
  inputs: [
    {
      table: "branch_detail",
      pairColumns: ["artifact_id"],
      orgExpr: "organization_id",
      columns: ["artifact_id", "organization_id"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "branch_activity_atoms",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        "attribution_kind",
        "branch_artifact_id",
        "compatibility_alias_for_source_event_id",
        "completeness",
        "created_at",
        "occurred_at",
        "organization_id",
        "pull_request_detail_id",
        "source",
        "source_event_id",
        "version",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: `CASE WHEN source IN (${canonicalBranchActivitySources
            .map((source) => `'${source}'`)
            .join(", ")}) THEN branch_artifact_id END`,
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "pull_request_detail",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: ["branch_artifact_id", "id", "organization_id"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "branch_artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "artifact_links",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        "branch_participation",
        "link_type",
        "metadata",
        "organization_id",
        "source_id",
        "target_id",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "target_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "session_detail",
      pairColumns: ["artifact_id"],
      orgExpr: "organization_id",
      columns: ["artifact_id", "last_activity_at"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Artifact,
          expr: "artifact_id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "artifacts",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: ["id", "organization_id", "type"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Artifact,
          expr: `CASE WHEN type = '${ArtifactType.SESSION}' THEN id END`,
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
  ],
  recomputeSql(organizationId, targetIds) {
    return Prisma.sql`
      SELECT b.artifact_id::text AS target_id,
             ${branchCandidateActivityExpr(BranchCandidateActivity.Live)} AS last_activity_at
      FROM branch_detail b
      CROSS JOIN LATERAL (
        SELECT b.artifact_id AS id, b.organization_id AS organization_id
      ) a
      ${branchCandidateActivityJoinsSql(BranchCandidateActivity.Live)}
      WHERE b.organization_id = ${organizationId}::uuid
        AND b.artifact_id = ANY (${[...targetIds]}::uuid[])
    `;
  },
};
