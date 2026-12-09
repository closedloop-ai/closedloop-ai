import { ArtifactType, Prisma } from "@repo/database";
import {
  StoredValuePriority,
  StoredValueSubjectKind,
} from "./stored-value-types";

export const STORED_VALUE_SUBJECT_RESOLVERS: Readonly<
  Record<StoredValueSubjectKind, SubjectResolver>
> = {
  [StoredValueSubjectKind.Branch]: {
    priority: StoredValuePriority.Fresh,
    sql: () => branchesKeyedBySql(StoredValueSubjectKind.Branch, "artifact_id"),
  },
  [StoredValueSubjectKind.Artifact]: {
    priority: StoredValuePriority.Fresh,
    sql: () => Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (
        SELECT value_key, marked_at,
               CASE WHEN subject_kind = ${StoredValueSubjectKind.Artifact}
                    THEN subject_key::uuid END AS id
        FROM subjects WHERE subject_kind = ${StoredValueSubjectKind.Artifact}
      ) s
      CROSS JOIN LATERAL (
        SELECT s.id AS branch_id
        UNION
        SELECT link.target_id FROM artifact_links link WHERE link.source_id = s.id
      ) reached
      INNER JOIN branch_detail bd ON bd.artifact_id = reached.branch_id
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `,
  },
  [StoredValueSubjectKind.Repository]: {
    priority: StoredValuePriority.FanOut,
    sql: () =>
      branchesKeyedBySql(StoredValueSubjectKind.Repository, "repository_id"),
  },
  [StoredValueSubjectKind.Organization]: {
    priority: StoredValuePriority.FanOut,
    sql: () =>
      branchesKeyedBySql(
        StoredValueSubjectKind.Organization,
        "organization_id"
      ),
  },
  [StoredValueSubjectKind.PullRequest]: {
    priority: StoredValuePriority.Fresh,
    sql: () =>
      branchesKeyedBySql(
        StoredValueSubjectKind.PullRequest,
        "current_pull_request_detail_id"
      ),
  },
  [StoredValueSubjectKind.PullRequestRepository]: {
    priority: StoredValuePriority.FanOut,
    sql: () => Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (
        SELECT value_key, marked_at,
               CASE WHEN subject_kind = ${StoredValueSubjectKind.PullRequestRepository}
                    THEN subject_key::uuid END AS id
        FROM subjects WHERE subject_kind = ${StoredValueSubjectKind.PullRequestRepository}
      ) s
      INNER JOIN pull_request_detail pr ON pr.repository_id = s.id
      INNER JOIN branch_detail bd ON bd.artifact_id = pr.branch_artifact_id
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `,
  },
  [StoredValueSubjectKind.InstallationRepositoryName]: {
    priority: StoredValuePriority.FanOut,
    sql: () => Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (${ownerAndNameSubjectsSql(StoredValueSubjectKind.InstallationRepositoryName)}) s
      INNER JOIN github_installations installation ON installation.id = s.owner_id
      INNER JOIN branch_detail bd ON bd.organization_id = installation.organization_id
        AND bd.repository_full_name = s.name
        AND bd.repository_id IS NULL
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `,
  },
  [StoredValueSubjectKind.RepositoryName]: {
    priority: StoredValuePriority.FanOut,
    sql: () => Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (${ownerAndNameSubjectsSql(StoredValueSubjectKind.RepositoryName)}) s
      INNER JOIN branch_detail bd ON bd.organization_id = s.owner_id
        AND bd.repository_full_name = s.name
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `,
  },
  [StoredValueSubjectKind.All]: {
    priority: StoredValuePriority.Backfill,
    sql: () => Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (
        SELECT value_key, marked_at
        FROM subjects WHERE subject_kind = ${StoredValueSubjectKind.All}
      ) s
      CROSS JOIN branch_detail bd
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `,
  },
};

export function resolvedTargetsSql(): Prisma.Sql {
  return Prisma.join(
    Object.values(StoredValueSubjectKind).map(
      (kind) => Prisma.sql`
        SELECT resolved.*, ${STORED_VALUE_SUBJECT_RESOLVERS[kind].priority}::smallint AS priority
        FROM (${STORED_VALUE_SUBJECT_RESOLVERS[kind].sql()}) resolved(value_key, target_key, organization_id, marked_at)
      `
    ),
    " UNION ALL "
  );
}

type SubjectResolver = {
  priority: (typeof StoredValuePriority)[keyof typeof StoredValuePriority];
  sql: () => Prisma.Sql;
};

function branchesKeyedBySql(
  kind: StoredValueSubjectKind,
  column:
    | "artifact_id"
    | "repository_id"
    | "organization_id"
    | "current_pull_request_detail_id"
): Prisma.Sql {
  return Prisma.sql`
      SELECT s.value_key, bd.artifact_id::text, bd.organization_id, s.marked_at
      FROM (
        SELECT value_key, marked_at,
               CASE WHEN subject_kind = ${kind}
                    THEN subject_key::uuid END AS id
        FROM subjects WHERE subject_kind = ${kind}
      ) s
      INNER JOIN branch_detail bd ON bd.${Prisma.raw(column)} = s.id
      INNER JOIN artifacts branch ON branch.id = bd.artifact_id
        AND branch.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `;
}

export function ownerAndNameSubjectKeyExpr(
  ownerColumn: string,
  nameExpr: string
): string {
  return `${ownerColumn}||':'||${nameExpr}`;
}

function ownerAndNameSubjectsSql(kind: StoredValueSubjectKind): Prisma.Sql {
  return Prisma.sql`
        SELECT value_key, marked_at,
               CASE WHEN subject_kind = ${kind}
                    THEN left(subject_key, 36)::uuid END AS owner_id,
               substr(subject_key, 38) AS name
        FROM subjects WHERE subject_kind = ${kind}`;
}
