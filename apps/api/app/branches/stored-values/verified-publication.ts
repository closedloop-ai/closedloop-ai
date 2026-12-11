import { Prisma } from "@repo/database";
import { verifiedBranchPublicationSql } from "@/app/branches/cloud-branch-eligibility";
import {
  type StoredValue,
  StoredValueFanOut,
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

export const verifiedPublicationStoredValue: StoredValue = {
  key: StoredValueKey.VerifiedPublication,
  target: {
    table: "branch_detail",
    keyColumn: "artifact_id",
    keyType: "uuid",
  },
  columns: ["verified_publication"],
  derivationVersion: 1,
  batchSize: 200,
  inputs: [
    {
      table: "branch_detail",
      pairColumns: ["artifact_id"],
      orgExpr: "organization_id",
      columns: [
        "artifact_id",
        "branch_name",
        "first_pushed_at",
        "organization_id",
        "push_source",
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
      table: "pull_request_detail",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        "branch_artifact_id",
        "head_ref_name",
        "head_ref_oid",
        "head_repository_default_branch_availability",
        "head_repository_default_branch_completeness",
        "head_repository_default_branch_credential_type",
        "head_repository_default_branch_mechanism",
        "head_repository_default_branch_name",
        "head_repository_default_branch_observation_key",
        "head_repository_default_branch_observed_at",
        "head_repository_default_branch_reason",
        "head_repository_default_branch_source",
        "head_repository_default_branch_trigger",
        "head_repository_full_name",
        "head_repository_github_id",
        "organization_id",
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
      table: "github_installation_repositories",
      pairColumns: ["id"],
      orgExpr: null,
      columns: ["github_repo_id", "id", "installation_id", "removed_at"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Repository,
          expr: "id",
          fanOut: StoredValueFanOut.Repository,
        },
      ],
    },
    {
      table: "github_installations",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: ["id", "organization_id", "status"],
      subjects: [
        {
          kind: StoredValueSubjectKind.Organization,
          expr: "organization_id",
          fanOut: StoredValueFanOut.Organization,
          reason: "install status",
        },
      ],
    },
  ],
  recomputeSql(organizationId, targetIds) {
    return Prisma.sql`
      SELECT b.artifact_id::text AS target_id,
             COALESCE(${verifiedBranchPublicationSql()}, FALSE) AS verified_publication
      FROM branch_detail b
      CROSS JOIN LATERAL (
        SELECT b.artifact_id AS id, b.organization_id AS organization_id
      ) a
      WHERE b.organization_id = ${organizationId}::uuid
        AND b.artifact_id = ANY (${[...targetIds]}::uuid[])
    `;
  },
};
