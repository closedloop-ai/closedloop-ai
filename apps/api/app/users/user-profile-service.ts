import type { DocumentType } from "@repo/api/src/types/document";
import { InsightsScope } from "@repo/api/src/types/insights";
import type {
  ContributionDay,
  DocumentsByType,
  UserContributionHeatmap,
  UserMilestone,
  UserProfileHeadline,
  UserProfileMilestones,
  UserProfileStanding,
  UserProfileStats,
  UserStreak,
} from "@repo/api/src/types/user";
import { MilestoneKind } from "@repo/api/src/types/user";
import { ArtifactType, GitHubPRState, Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  countDistinctMergedPrsFrom,
  PROJECTED_PR_IDENTITY_SQL,
} from "@/app/insights/merged-pr-queries";
import { orgMergedPullRequestMembershipSql } from "@/lib/pull-request-population";

export const userProfileService = {
  async getUserProfileHeadline(
    userId: string,
    organizationId: string,
    startDate?: Date
  ): Promise<UserProfileHeadline> {
    try {
      const rangedCreatedAt = startDate ? { gte: startDate } : undefined;

      const [
        totalArtifacts,
        artifactsByTypeRaw,
        totalComments,
        totalPRsLanded,
      ] = await Promise.all([
        withDb((db) =>
          db.artifact.count({
            where: {
              createdById: userId,
              organizationId,
              type: ArtifactType.DOCUMENT,
              createdAt: rangedCreatedAt,
            },
          })
        ),
        withDb((db) =>
          db.artifact.groupBy({
            by: ["subtype"],
            where: {
              createdById: userId,
              organizationId,
              type: ArtifactType.DOCUMENT,
              createdAt: rangedCreatedAt,
            },
            _count: { id: true },
          })
        ),
        withDb((db) =>
          db.comment.count({
            where: {
              authorId: userId,
              thread: { organizationId },
              createdAt: rangedCreatedAt,
            },
          })
        ),
        countDistinctMergedPrsFrom(
          { organizationId, userId, scope: InsightsScope.Me },
          startDate ?? null
        ),
      ]);

      const artifactsByType: DocumentsByType[] = artifactsByTypeRaw.flatMap(
        (row) => {
          if (row.subtype === null) {
            return [];
          }
          return [{ type: row.subtype as DocumentType, count: row._count.id }];
        }
      );

      return {
        totalDocuments: totalArtifacts,
        documentsByType: artifactsByType,
        totalComments,
        totalPRsLanded,
        totalLoops: 0,
        avgConcurrency: 0,
        totalTokensInput: 0,
        totalTokensOutput: 0,
        totalEstimatedCost: 0,
      };
    } catch (error) {
      log.error("[users-service] Failed to get user profile headline", {
        error: error instanceof Error ? error.message : String(error),
        userId,
        organizationId,
      });
      throw error;
    }
  },

  async getUserContributionHeatmap(
    userId: string,
    organizationId: string
  ): Promise<UserContributionHeatmap> {
    try {
      const oneYearAgo = new Date();
      oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

      const contributionData = await withDb((db) =>
        db.$queryRaw<{ day: string; n: number }[]>(
          Prisma.sql`
              SELECT
                to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
                COUNT(*)::int AS n
              FROM artifacts
              WHERE created_by_id = ${userId}::uuid
                AND organization_id = ${organizationId}::uuid
                AND "type" = ${ArtifactType.DOCUMENT}::"ArtifactType"
                AND created_at >= ${oneYearAgo}
              GROUP BY day
            `
        )
      );

      return {
        contributionHeatmap: buildContributionHeatmap(contributionData),
      };
    } catch (error) {
      log.error("[users-service] Failed to get user contribution heatmap", {
        error: error instanceof Error ? error.message : String(error),
        userId,
        organizationId,
      });
      throw error;
    }
  },

  async getUserStats(
    userId: string,
    organizationId: string,
    startDate?: Date
  ): Promise<UserProfileStats> {
    const [headline, heatmap] = await Promise.all([
      this.getUserProfileHeadline(userId, organizationId, startDate),
      this.getUserContributionHeatmap(userId, organizationId),
    ]);
    return { ...headline, ...heatmap };
  },

  async getUserProfileStanding(
    userId: string,
    organizationId: string
  ): Promise<UserProfileStanding> {
    try {
      const scanStart = new Date();
      scanStart.setDate(scanStart.getDate() - (STREAK_SCAN_DAYS - 1));

      const activeDayRows = await withDb((db) =>
        db.$queryRaw<{ day: string }[]>(
          Prisma.sql`
              SELECT DISTINCT
                to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day
              FROM artifacts
              WHERE created_by_id = ${userId}::uuid
                AND organization_id = ${organizationId}::uuid
                AND "type" = ${ArtifactType.DOCUMENT}::"ArtifactType"
                AND created_at >= ${scanStart}
              ORDER BY day
            `
        )
      );

      return { streak: computeStreak(activeDayRows.map((row) => row.day)) };
    } catch (error) {
      log.error("[users-service] Failed to get user profile standing", {
        error: error instanceof Error ? error.message : String(error),
        userId,
        organizationId,
      });
      throw error;
    }
  },

  async getUserProfileMilestones(
    userId: string,
    organizationId: string
  ): Promise<UserProfileMilestones> {
    try {
      const [prLandedThresholdRows, documentDates] = await Promise.all([
        withDb((db) =>
          db.$queryRaw<{ threshold: number; earned_at: Date }[]>(
            Prisma.sql`
                WITH landings AS (
                  SELECT
                    ${PROJECTED_PR_IDENTITY_SQL} AS identity,
                    MIN(p.merged_at) AS landed_at
                  FROM pull_request_detail p
                  JOIN artifacts a ON a.id = p.branch_artifact_id
                  LEFT JOIN github_installation_repositories pr_repository
                    ON pr_repository.id = p.repository_id
                  WHERE a.organization_id = ${organizationId}::uuid
                    AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
                    AND a.created_by_id = ${userId}::uuid
                    AND p.pr_state = ${GitHubPRState.MERGED}::"GitHubPRState"
                    AND p.merged_at IS NOT NULL
                    AND ${orgMergedPullRequestMembershipSql(organizationId)}
                  GROUP BY 1
                ),
                ordered AS (
                  SELECT
                    landed_at,
                    ROW_NUMBER() OVER (ORDER BY landed_at, identity) AS n
                  FROM landings
                ),
                thresholds AS (
                  SELECT UNNEST(${Prisma.sql`ARRAY[${Prisma.join([
                    ...PR_LANDED_THRESHOLDS,
                  ])}]::int[]`}) AS threshold
                )
                SELECT t.threshold::int AS threshold, o.landed_at AS earned_at
                FROM thresholds t
                JOIN ordered o ON o.n = t.threshold
                ORDER BY t.threshold
              `
          )
        ),
        withDb((db) =>
          db.artifact.findMany({
            where: {
              createdById: userId,
              organizationId,
              type: ArtifactType.DOCUMENT,
            },
            select: { createdAt: true },
            orderBy: { createdAt: "asc" },
            take: MILESTONE_SCAN_CAP,
          })
        ),
      ]);

      const milestones: UserMilestone[] = [];
      milestones.push(
        ...earnedCrossingMilestones(
          MilestoneKind.PrsLanded,
          prLandedThresholdRows
        ),
        ...earnedThresholdMilestones(
          MilestoneKind.DocumentsCreated,
          DOCUMENTS_THRESHOLDS,
          documentDates.map((row) => row.createdAt)
        )
      );

      milestones.sort((a, b) => b.earnedAt.getTime() - a.earnedAt.getTime());

      return { milestones };
    } catch (error) {
      log.error("[users-service] Failed to get user profile milestones", {
        error: error instanceof Error ? error.message : String(error),
        userId,
        organizationId,
      });
      throw error;
    }
  },
};

function toDateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildContributionHeatmap(
  rows: { day: string; n: number }[]
): ContributionDay[] {
  const countsByDate = new Map(rows.map((row) => [row.day, row.n]));

  const result: ContributionDay[] = [];
  const today = new Date();
  const totalDays = 364;
  for (let i = totalDays - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = toDateKey(d);
    result.push({ date: key, count: countsByDate.get(key) ?? 0 });
  }
  return result;
}

export const STREAK_SCAN_DAYS = 366;

export const MILESTONE_SCAN_CAP = 20_000;

export const PR_LANDED_THRESHOLDS = [10, 50, 100, 250, 500, 1000] as const;
export const DOCUMENTS_THRESHOLDS = [10, 50, 100, 250, 500, 1000] as const;

function computeStreak(activeDayKeys: string[]): UserStreak | null {
  if (activeDayKeys.length === 0) {
    return null;
  }

  const days = activeDayKeys.map((key) => dayKeyToUtcIndex(key));
  days.sort((a, b) => a - b);

  let bestDays = 1;
  let run = 1;
  for (let i = 1; i < days.length; i++) {
    run = days[i] - days[i - 1] === 1 ? run + 1 : 1;
    if (run > bestDays) {
      bestDays = run;
    }
  }

  const todayIndex = dayKeyToUtcIndex(toDateKey(new Date()));
  const lastActive = days.at(-1) ?? todayIndex;
  const gapFromToday = todayIndex - lastActive;

  let currentDays = 0;
  if (gapFromToday <= 1) {
    currentDays = 1;
    for (let i = days.length - 1; i > 0; i--) {
      if (days[i] - days[i - 1] === 1) {
        currentDays++;
      } else {
        break;
      }
    }
  }

  return { currentDays, bestDays };
}

function dayKeyToUtcIndex(key: string): number {
  const ms = Date.parse(`${key}T00:00:00Z`);
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

function earnedThresholdMilestones(
  kind: MilestoneKind,
  thresholds: readonly number[],
  timestamps: (Date | null)[]
): UserMilestone[] {
  const total = timestamps.length;
  const out: UserMilestone[] = [];
  for (const threshold of thresholds) {
    if (total < threshold) {
      break;
    }
    const earnedAt = timestamps[threshold - 1];
    if (earnedAt) {
      out.push({ kind, threshold, earnedAt });
    }
  }
  return out;
}

function earnedCrossingMilestones(
  kind: MilestoneKind,
  rows: { threshold: number | bigint; earned_at: Date }[]
): UserMilestone[] {
  return rows.map((row) => ({
    kind,
    threshold: Number(row.threshold),
    earnedAt: row.earned_at,
  }));
}
