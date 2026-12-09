import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchPersonProvider } from "@repo/api/src/types/branch-identity";
import { Prisma } from "@repo/database";
import { GITHUB_SHADOW_CLERK_PREFIX } from "@/app/comments/github-shadow-identity";
import {
  closedloopPersonKeySql,
  observedPushOwnerSql,
} from "../branch-read-service/branch-session-identity-sql";

function inferredOwnerSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT inferred_candidate.person_key AS owner_key
    FROM (
      (${commitAuthorOwnerSql()})
      UNION ALL
      (${pullRequestAuthorOwnerSql()})
    ) inferred_candidate
    ORDER BY inferred_candidate.rung ASC, inferred_candidate.person_key ASC
    LIMIT 1
  `;
}

function inferredOwnerPersonSql(rung: number): Prisma.Sql {
  return Prisma.sql`
    ${rung}::int AS rung,
    ${closedloopPersonKeySql(Prisma.sql`gc.user_id`)} AS person_key
  `;
}

function inferredOwnerConnectionJoinSql(loginColumn: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    INNER JOIN github_user_connections gc
      ON gc.organization_id = a.organization_id
      AND gc.login = ${loginColumn}
  `;
}

function commitAuthorOwnerSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT
      ${inferredOwnerPersonSql(1)}
    FROM (
      SELECT commits.author_login
      FROM commit_detail commits
      WHERE commits.branch_artifact_id = a.id
        AND commits.author_login IS NOT NULL
        AND commits.author_login <> ''
      ORDER BY commits.committed_at ASC NULLS LAST, commits.sha ASC
      LIMIT 1
    ) earliest_commit
    ${inferredOwnerConnectionJoinSql(Prisma.sql`earliest_commit.author_login`)}
  `;
}

function pullRequestAuthorOwnerSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT
      ${inferredOwnerPersonSql(2)}
    FROM pull_request_detail pr
    ${inferredOwnerConnectionJoinSql(Prisma.sql`pr.author_login`)}
    WHERE pr.organization_id = a.organization_id
      AND pr.branch_artifact_id = a.id
      AND pr.author_login IS NOT NULL
      AND pr.author_login <> ''
    ORDER BY
      pr.repository_full_name ASC,
      pr.repository_id ASC,
      pr.number ASC,
      pr.id ASC
    LIMIT 1
  `;
}

export function branchOwnerChainLateralSql(): Prisma.Sql {
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT COALESCE(observed_push.owner_key, inferred.owner_key) AS owner_key
      FROM (${observedPushOwnerSql()}) observed_push
      LEFT JOIN LATERAL (${inferredOwnerSql()}) inferred
        ON observed_push.owner_key IS NULL
    ) branch_owner_chain ON TRUE
  `;
}

export function branchOwnerSeedCandidateSql(scope: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT a.id, branch_owner.user_id
    FROM artifacts a
    ${branchOwnerSeedOwnerLateralSql()}
    WHERE a.type = ${ArtifactType.Branch}::"ArtifactType"
      AND a.assignee_id IS NULL
      AND ${scope}
  `;
}

export function branchOwnerSeedOwnerLateralSql(): Prisma.Sql {
  return Prisma.sql`
    CROSS JOIN LATERAL (
      SELECT u.id AS user_id
      FROM branch_detail b
      ${branchOwnerChainLateralSql()}
      CROSS JOIN LATERAL (
        SELECT owner_user.id, owner_user.organization_id, owner_user.clerk_id
        FROM users owner_user
        WHERE owner_user.id = CASE
          WHEN starts_with(branch_owner_chain.owner_key, ${`${BranchPersonProvider.ClosedLoop}:`})
            THEN split_part(branch_owner_chain.owner_key, ':', 2)::uuid
        END
        OFFSET 0
      ) u
      WHERE b.artifact_id = a.id
        AND b.organization_id = a.organization_id
        AND u.organization_id = a.organization_id
        AND u.clerk_id NOT LIKE ${`${GITHUB_SHADOW_CLERK_PREFIX}%`}
      OFFSET 0
    ) branch_owner
  `;
}
