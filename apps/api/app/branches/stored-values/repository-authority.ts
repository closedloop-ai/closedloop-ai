import { Prisma } from "@repo/database";
import {
  type StoredValue,
  StoredValueFanOut,
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";
import { ownerAndNameSubjectKeyExpr } from "@/app/stored-values/subject-resolvers";
import { cloudBranchAuthorityEligibleIdsOfBranchRowsSql } from "./gate-recompute-sql";

export const repositoryAuthorityStoredValue: StoredValue = {
  key: StoredValueKey.RepositoryAuthority,
  target: {
    table: "branch_detail",
    keyColumn: "artifact_id",
    keyType: "uuid",
  },
  columns: ["repository_authority_eligible"],
  derivationVersion: 1,
  batchSize: 50,
  inputs: [
    {
      table: "branch_detail",
      pairColumns: ["artifact_id"],
      orgExpr: "organization_id",
      columns: [
        "artifact_id",
        "branch_name",
        "current_pull_request_detail_id",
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
      table: "pull_request_detail",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        "branch_artifact_id",
        ...defaultBranchGroupColumns("head_repository_default_branch"),
        "head_repository_full_name",
        "head_repository_github_id",
        "id",
        "organization_id",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Branch,
          expr: "branch_artifact_id",
          fanOut: StoredValueFanOut.One,
        },
        {
          kind: StoredValueSubjectKind.PullRequest,
          expr: "id",
          fanOut: StoredValueFanOut.One,
        },
      ],
    },
    {
      table: "github_installation_repositories",
      pairColumns: ["id"],
      orgExpr: null,
      columns: [
        ...defaultBranchGroupColumns("default_branch"),
        "full_name",
        "github_repo_id",
        "id",
        "installation_id",
        "removed_at",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.Repository,
          expr: "id",
          fanOut: StoredValueFanOut.Repository,
        },
        {
          kind: StoredValueSubjectKind.InstallationRepositoryName,
          expr: ownerAndNameSubjectKeyExpr(
            "installation_id",
            "lower(full_name)"
          ),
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
    {
      table: "public_repositories",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        ...defaultBranchGroupColumns("default_branch"),
        "full_name",
        "github_repo_id",
        "organization_id",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.RepositoryName,
          expr: ownerAndNameSubjectKeyExpr(
            "organization_id",
            "lower(full_name)"
          ),
          fanOut: StoredValueFanOut.Repository,
        },
      ],
    },
    {
      table: "github_observed_repository",
      pairColumns: ["id"],
      orgExpr: "organization_id",
      columns: [
        ...defaultBranchGroupColumns("default_branch"),
        "github_repo_id",
        "organization_id",
        "repository_full_name",
        "verification_state",
      ],
      subjects: [
        {
          kind: StoredValueSubjectKind.RepositoryName,
          expr: ownerAndNameSubjectKeyExpr(
            "organization_id",
            "repository_full_name"
          ),
          fanOut: StoredValueFanOut.Repository,
        },
      ],
    },
  ],
  recomputeSql(organizationId, targetIds) {
    return Prisma.sql`
      SELECT b.artifact_id::text AS target_id,
             b.artifact_id IN (
               SELECT eligible.branch_id
               FROM (${cloudBranchAuthorityEligibleIdsOfBranchRowsSql(organizationId, targetIds)}) eligible
             ) AS repository_authority_eligible
      FROM branch_detail b
      WHERE b.organization_id = ${organizationId}::uuid
        AND b.artifact_id = ANY (${[...targetIds]}::uuid[])
    `;
  },
};

function defaultBranchGroupColumns(prefix: string): string[] {
  return [
    "availability",
    "completeness",
    "credential_owner_id",
    "credential_type",
    "event_at",
    "mechanism",
    "name",
    "observation_key",
    "observed_at",
    "reason",
    "source",
    "trigger",
  ].map((column) => `${prefix}_${column}`);
}
