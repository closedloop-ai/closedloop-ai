import { analytics } from "@repo/analytics/server";
import type { PullRequestRatingSummary } from "@repo/api/src/types/pull-request-rating";
import { Result, Status } from "@repo/api/src/types/result";
import { ArtifactType, withDb } from "@repo/database";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export const pullRequestRatingsService = {
  async getRating(
    pullRequestId: string,
    userId: string,
    organizationId: string
  ): Promise<Result<PullRequestRatingSummary>> {
    const fetched = await withDb(async (db) => {
      const pullRequest = await db.artifact.findFirst({
        where: {
          id: pullRequestId,
          organizationId,
          type: ArtifactType.BRANCH,
        },
        select: { id: true },
      });

      if (!pullRequest) {
        return null;
      }

      const [userRating, aggregate] = await Promise.all([
        db.artifactRating.findUnique({
          where: {
            artifactId_userId_organizationId: {
              artifactId: pullRequestId,
              userId,
              organizationId,
            },
          },
          select: RATING_SUMMARY_SELECT,
        }),
        db.artifactRating.aggregate({
          where: { artifactId: pullRequestId, organizationId },
          _avg: { score: true },
          _count: { _all: true },
        }),
      ]);

      return { userRating, aggregate };
    });

    if (!fetched) {
      return Result.err(Status.NotFound);
    }

    const { userRating, aggregate } = fetched;
    return Result.ok({
      average: aggregate._avg?.score ?? 0,
      count: aggregate._count._all,
      userRating: userRating
        ? {
            id: userRating.id,
            userId: userRating.userId,
            score: userRating.score,
            comment: userRating.comment ?? "",
            createdAt: userRating.createdAt,
            updatedAt: userRating.updatedAt,
          }
        : null,
    });
  },

  upsertRating(
    pullRequestId: string,
    userId: string,
    organizationId: string,
    score: number,
    comment: string,
    recordWrite?: RecordWriteInTransaction<RatingWrite>
  ): Promise<Result<PullRequestRatingSummary>> {
    return withDb.tx(async (tx) => {
      const pullRequest = await tx.artifact.findFirst({
        where: {
          id: pullRequestId,
          organizationId,
          type: ArtifactType.BRANCH,
        },
        select: { id: true },
      });

      if (!pullRequest) {
        return Result.err(Status.NotFound);
      }

      const existingRating = await tx.artifactRating.findUnique({
        where: {
          artifactId_userId_organizationId: {
            artifactId: pullRequestId,
            userId,
            organizationId,
          },
        },
        select: PREVIOUS_RATING_SELECT,
      });

      const isUpdate = !!existingRating;

      const rating = await tx.artifactRating.upsert({
        where: {
          artifactId_userId_organizationId: {
            artifactId: pullRequestId,
            userId,
            organizationId,
          },
        },
        update: { score, comment },
        create: {
          artifactId: pullRequestId,
          userId,
          organizationId,
          score,
          comment,
        },
      });

      await recordWrite?.(tx, {
        changed: !(
          existingRating?.score === score &&
          (existingRating.comment ?? "") === comment
        ),
      });

      const aggregate = await tx.artifactRating.aggregate({
        where: { artifactId: pullRequestId, organizationId },
        _avg: { score: true },
        _count: { _all: true },
      });

      analytics.capture({
        event: isUpdate ? "PR Rating Updated" : "PR Rating Submitted",
        distinctId: userId,
        properties: {
          pullRequestId,
          organizationId,
          score,
          hasComment: !!comment,
          previousScore: existingRating?.score,
          averageRating: aggregate._avg?.score ?? 0,
          totalRatings: aggregate._count._all,
        },
      });

      return Result.ok({
        average: aggregate._avg?.score ?? 0,
        count: aggregate._count._all,
        userRating: {
          id: rating.id,
          userId: rating.userId,
          score: rating.score,
          comment: rating.comment ?? "",
          createdAt: rating.createdAt,
          updatedAt: rating.updatedAt,
        },
      });
    });
  },
};

type RatingSummaryRow = {
  id: string;
  userId: string;
  score: number;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const RATING_SUMMARY_SELECT = {
  id: true,
  userId: true,
  score: true,
  comment: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Record<keyof RatingSummaryRow, true>;

type PreviousRatingRow = {
  score: number;
  comment: string | null;
};

const PREVIOUS_RATING_SELECT = {
  score: true,
  comment: true,
} as const satisfies Record<keyof PreviousRatingRow, true>;

export type RatingWrite = { changed: boolean };
