import { ArtifactType, Prisma } from "@repo/database";
import {
  branchLinkedSessionCountSql,
  branchProductWroteExistsSql,
} from "@/app/branches/branch-contribution-sql";
import {
  type StoredValue,
  StoredValueFanOut,
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

export const sessionLinkFactsStoredValue: StoredValue = {
  key: StoredValueKey.SessionLinkFacts,
  target: {
    table: "branch_detail",
    keyColumn: "artifact_id",
    keyType: "uuid",
  },
  columns: ["has_wrote_session", "session_count"],
  derivationVersion: 1,
  batchSize: 200,
  inputs: [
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
      columns: ["artifact_id", "canonical_copy_id"],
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
          expr: "id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
  ],
  recomputeSql(organizationId, targetIds) {
    return Prisma.sql`
      SELECT a.id::text AS target_id,
             ${branchProductWroteExistsSql()} AS has_wrote_session,
             ${branchLinkedSessionCountSql()} AS session_count
      FROM artifacts a
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
        AND a.id = ANY (${[...targetIds]}::uuid[])
    `;
  },
};
