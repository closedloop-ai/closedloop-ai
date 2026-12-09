import { InsightsScope } from "@repo/api/src/types/insights";
import { GitHubPRState, Prisma, withDb } from "@repo/database";
import type { ProjectedPrIdentityInput } from "@/app/insights/merged-pr-loc";
import type { InsightsScopeContext } from "@/app/insights/service/scope";
import { toNumber } from "@/lib/prisma-number";
import {
  orgMergedPullRequestMembershipSql,
  sessionLinkedPullRequestMembershipSql,
} from "@/lib/pull-request-population";
import type { MergedPrVerificationCensus } from "./delivery-measurement";

export const MERGED_PR_SCAN_CAP = 25_000;

export type MergedPrRow = ProjectedPrIdentityInput & {
  mergedAt: Date | null;
  prState: string | null;
  lastVerifiedAt: Date | null;
  branchArtifactId: string;
  repository: { name: string; fullName: string } | null;
  branchArtifact: {
    id: string;
    createdAt: Date;
    _count: { pullRequestDetails: number };
  };
  additions: number | null;
  deletions: number | null;
};

export function fetchMergedPrs(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<MergedPrRow[]> {
  return withDb(async (db) => {
    const scanned = await db.$queryRaw<{ id: string }[]>(
      Prisma.sql`
        SELECT p.id
        FROM pull_request_detail p
        JOIN artifacts a ON a.id = p.branch_artifact_id
        WHERE ${pullRequestScopeSql(ctx)}
          AND p.pr_state = ${GitHubPRState.MERGED}::"GitHubPRState"
          AND p.merged_at >= ${start} AND p.merged_at <= ${end}
          AND ${orgMergedPullRequestMembershipSql(ctx.organizationId)}
        ORDER BY p.merged_at DESC, p.id ASC
        LIMIT ${MERGED_PR_SCAN_CAP}`
    );
    const scannedIds = scanned.map((row) => row.id);
    if (scannedIds.length === 0) {
      return [];
    }
    const scanIndexById = new Map(
      scannedIds.map((id, index) => [id, index] as const)
    );
    const details = await db.pullRequestDetail.findMany({
      where: { id: { in: scannedIds } },
      select: {
        mergedAt: true,
        prState: true,
        lastVerifiedAt: true,
        repositoryId: true,
        repositoryFullName: true,
        branchArtifactId: true,
        repository: { select: { name: true, fullName: true } },
        branchArtifact: {
          select: {
            id: true,
            createdAt: true,
            _count: { select: { pullRequestDetails: true } },
          },
        },
        id: true,
        number: true,
        githubId: true,
        additions: true,
        deletions: true,
      },
    });
    return [...details].sort(
      (left, right) =>
        (scanIndexById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
        (scanIndexById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
    );
  });
}

export const PROJECTED_PR_IDENTITY_SQL = Prisma.sql`
  CASE
    WHEN COALESCE(
      NULLIF(pr_repository.full_name, ''),
      NULLIF(p.repository_full_name, '')
    ) IS NOT NULL
      THEN 'repo:' || lower(COALESCE(
        NULLIF(pr_repository.full_name, ''),
        NULLIF(p.repository_full_name, '')
      )) || '#' || p.number::text
    WHEN p.repository_id IS NOT NULL
      THEN 'repoId:' || p.repository_id::text || '#' || p.number::text
    WHEN NULLIF(p.github_id, '') IS NOT NULL
      THEN 'gh:' || p.github_id
    ELSE 'row:' || p.id::text
  END`;

function countDistinctPrs(
  ctx: InsightsScopeContext,
  predicate: Prisma.Sql
): Promise<number> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<{ n: number }[]>(
      Prisma.sql`
        SELECT COUNT(*)::int AS n
        FROM (
          SELECT DISTINCT ${PROJECTED_PR_IDENTITY_SQL} AS identity
          FROM pull_request_detail p
          JOIN artifacts a ON a.id = p.branch_artifact_id
          LEFT JOIN github_installation_repositories pr_repository
            ON pr_repository.id = p.repository_id
          WHERE ${pullRequestScopeSql(ctx)} AND ${predicate}
            AND ${orgMergedPullRequestMembershipSql(ctx.organizationId)}
        ) AS distinct_prs`
    );
    return toNumber(rows[0]?.n);
  });
}

function pullRequestScopeSql(ctx: InsightsScopeContext): Prisma.Sql {
  return Prisma.sql`${artifactScopeSql(ctx)}
    AND p.organization_id = ${ctx.organizationId}::uuid
    AND COALESCE((
      SELECT b.has_wrote_session
      FROM branch_detail b
      WHERE b.artifact_id = a.id
    ), FALSE)`;
}

export function artifactScopeSql(ctx: InsightsScopeContext): Prisma.Sql {
  const org = Prisma.sql`a.organization_id = ${ctx.organizationId}::uuid`;
  if (ctx.scope === InsightsScope.Me) {
    return Prisma.sql`${org} AND a.created_by_id = ${ctx.userId}::uuid`;
  }
  if (ctx.scope === InsightsScope.Team && !ctx.teamId) {
    return Prisma.sql`false`;
  }
  if (ctx.scope === InsightsScope.Team && ctx.teamId) {
    return Prisma.sql`${org} AND EXISTS (
      SELECT 1 FROM team_members tm
      WHERE tm.user_id = a.created_by_id AND tm.team_id = ${ctx.teamId}::uuid
    )`;
  }
  return org;
}

export function countDistinctMergedPrsFrom(
  ctx: InsightsScopeContext,
  start: Date | null
): Promise<number> {
  const window = start
    ? Prisma.sql`p.merged_at >= ${start}`
    : Prisma.sql`p.merged_at IS NOT NULL`;
  return countDistinctPrs(
    ctx,
    Prisma.sql`p.pr_state = ${GitHubPRState.MERGED}::"GitHubPRState"
      AND ${window}`
  );
}

type MergedPrVerificationCensusRow = {
  hasSessionLinkedMergedPrs: boolean;
  hasVerifiedMergedPrs: boolean;
};

export function censusMergedPrVerification(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<MergedPrVerificationCensus> {
  const probe = (membership: Prisma.Sql) =>
    mergedPrExistsProbeSql(ctx, membership, start, end);
  return withDb(async (db) => {
    const rows = await db.$queryRaw<MergedPrVerificationCensusRow[]>(
      Prisma.sql`
        SELECT
          ${probe(
            sessionLinkedPullRequestMembershipSql(ctx.organizationId)
          )} AS "hasSessionLinkedMergedPrs",
          ${probe(
            orgMergedPullRequestMembershipSql(ctx.organizationId)
          )} AS "hasVerifiedMergedPrs"`
    );
    return {
      hasSessionLinkedMergedPrs: rows[0]?.hasSessionLinkedMergedPrs === true,
      hasVerifiedMergedPrs: rows[0]?.hasVerifiedMergedPrs === true,
    };
  });
}

function mergedPrExistsProbeSql(
  ctx: InsightsScopeContext,
  membership: Prisma.Sql,
  start: Date,
  end: Date
): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM pull_request_detail p
    JOIN artifacts a ON a.id = p.branch_artifact_id
    WHERE ${pullRequestScopeSql(ctx)}
      AND p.pr_state = ${GitHubPRState.MERGED}::"GitHubPRState"
      AND p.merged_at >= ${start} AND p.merged_at <= ${end}
      AND ${membership}
  )`;
}
