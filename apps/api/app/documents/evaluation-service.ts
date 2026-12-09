import type { DocumentRatingSummary } from "@repo/api/src/types/rating";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { ArtifactType, type TransactionClient, withDb } from "@repo/database";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import type { DocumentRatingWrite } from "./document-rating-receipt";

export const documentEvaluationService = {
  async getRating(
    documentId: string,
    userId: string,
    organizationId: string
  ): Promise<DocumentRatingSummary> {
    const userRating = await withDb((db) =>
      db.artifactRating.findUnique({
        where: {
          artifactId_userId_organizationId: {
            artifactId: documentId,
            userId,
            organizationId,
          },
        },
        select: {
          id: true,
          userId: true,
          score: true,
          comment: true,
          artifactVersion: true,
          createdAt: true,
          updatedAt: true,
        },
      })
    );

    const [avgResult, count] = await Promise.all([
      withDb((db) =>
        db.artifactRating.aggregate({
          where: { artifactId: documentId, organizationId },
          _avg: { score: true },
        })
      ),
      withDb((db) =>
        db.artifactRating.count({
          where: { artifactId: documentId, organizationId },
        })
      ),
    ]);

    return {
      average: avgResult._avg?.score ?? 0,
      count,
      userRating: userRating
        ? {
            id: userRating.id,
            userId: userRating.userId,
            score: userRating.score,
            comment: userRating.comment ?? undefined,
            documentVersion: userRating.artifactVersion ?? 0,
            createdAt: userRating.createdAt,
            updatedAt: userRating.updatedAt,
          }
        : null,
    };
  },

  upsertRating(
    documentId: string,
    userId: string,
    organizationId: string,
    score: number,
    comment?: string,
    recordWrite?: RecordWriteInTransaction<DocumentRatingWrite>
  ): Promise<Result<DocumentRatingSummary, StatusCode>> {
    const input = { documentId, userId, organizationId, score, comment };
    return writeInShape(recordWrite, {
      unrecorded: () =>
        withDb.tx((tx) => upsertRatingInTransaction(tx, input, undefined)),
      recorded: (record) =>
        withDb.tx((tx) =>
          upsertRatingInTransaction(tx, input, recordRatingChange(record))
        ),
    });
  },
};

const RATED_FIELDS = ["score", "comment", "artifactVersion"] as const;

const RATED_FIELDS_SELECT = {
  score: true,
  comment: true,
  artifactVersion: true,
} as const satisfies Record<(typeof RATED_FIELDS)[number], true>;

type RatingUpsertInput = {
  documentId: string;
  userId: string;
  organizationId: string;
  score: number;
  comment: string | undefined;
};

type RatingKey = {
  artifactId_userId_organizationId: {
    artifactId: string;
    userId: string;
    organizationId: string;
  };
};

type StoredRating = Awaited<
  ReturnType<TransactionClient["artifactRating"]["upsert"]>
>;

type RatingWriteHook = (
  tx: TransactionClient,
  key: RatingKey
) => Promise<
  (
    rating: StoredRating,
    requested: {
      score: number;
      comment: string | undefined;
      artifactVersion: number;
    }
  ) => Promise<void>
>;

function recordRatingChange(
  recordWrite: RecordWriteInTransaction<DocumentRatingWrite>
): RatingWriteHook {
  return async (tx, key) => {
    const previous = await tx.artifactRating.findUnique({
      where: key,
      select: RATED_FIELDS_SELECT,
    });
    return (rating, requested) =>
      recordWrite(tx, {
        changed:
          fieldsThatMoved(RATED_FIELDS, requested, previous ?? {}, rating)
            .length > 0,
      });
  };
}

async function upsertRatingInTransaction(
  tx: TransactionClient,
  input: RatingUpsertInput,
  hook: RatingWriteHook | undefined
): Promise<Result<DocumentRatingSummary, StatusCode>> {
  const { documentId, userId, organizationId, score, comment } = input;
  const currentDetail = await tx.documentDetail.findFirst({
    where: {
      artifactId: documentId,
      artifact: { organizationId, type: ArtifactType.DOCUMENT },
    },
    select: { latestVersion: true },
  });

  if (!currentDetail) {
    return Result.err(Status.NotFound);
  }

  const ratingKey: RatingKey = {
    artifactId_userId_organizationId: {
      artifactId: documentId,
      userId,
      organizationId,
    },
  };
  const afterUpsert = await hook?.(tx, ratingKey);

  const rating = await tx.artifactRating.upsert({
    where: ratingKey,
    update: {
      score,
      comment,
      artifactVersion: currentDetail.latestVersion,
      updatedAt: new Date(),
    },
    create: {
      artifactId: documentId,
      userId,
      organizationId,
      score,
      comment,
      artifactVersion: currentDetail.latestVersion,
    },
  });
  await afterUpsert?.(rating, {
    score,
    comment,
    artifactVersion: currentDetail.latestVersion,
  });

  const [avgResult, count] = await Promise.all([
    tx.artifactRating.aggregate({
      where: { artifactId: documentId, organizationId },
      _avg: { score: true },
    }),
    tx.artifactRating.count({
      where: { artifactId: documentId, organizationId },
    }),
  ]);

  return Result.ok({
    average: avgResult._avg?.score ?? 0,
    count,
    userRating: {
      id: rating.id,
      userId: rating.userId,
      score: rating.score,
      comment: rating.comment ?? undefined,
      documentVersion: rating.artifactVersion ?? 0,
      createdAt: rating.createdAt,
      updatedAt: rating.updatedAt,
    },
  });
}
