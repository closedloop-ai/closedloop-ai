import {
  type ArtifactPriorityMutationError,
  ArtifactPriorityMutationErrorCode,
  type ArtifactPriorityMutationStalePriority,
  type ExpectedPriorityById,
  stalePriorityConflict,
} from "@repo/api/src/types/artifact-priority-mutation";
import {
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import type { Priority } from "@repo/api/src/types/common";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import type { Result as ResultType } from "@repo/api/src/types/result";
import { Result, Status } from "@repo/api/src/types/result";
import {
  ArtifactType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { isUuid } from "@/lib/is-uuid";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { notFrozenTemplateSql } from "./frozen-template";

export type PriorityWritableArtifactType =
  | typeof ArtifactType.DOCUMENT
  | typeof ArtifactType.BRANCH
  | typeof ArtifactType.SESSION;

export type UpdateArtifactPriorityInput = {
  artifactId: string;
  artifactType: PriorityWritableArtifactType;
  organizationId: string;
  priority: Priority | null;
  expectedPriority?: Priority | null;
};

export type UpdateArtifactPrioritySuccess = {
  changed: boolean;
  beforePriority: Priority | null;
};

export type BulkPrioritySuccess = {
  updatedIds: string[];
  changedIds: string[];
  beforePriorities: Map<string, Priority | null>;
};

type LockedPriorityRow = { id: string; priority: Priority | null };

export const artifactBulkPriorityService = {
  batchUpdatePriority(
    documentIds: string[],
    priority: Priority | null,
    organizationId: string,
    expectedPriorityById?: ExpectedPriorityById
  ): Promise<ResultType<BulkPrioritySuccess, ArtifactPriorityMutationError>> {
    const uniqueIds = [...new Set(documentIds)];

    return withDb.tx(
      async (
        tx
      ): Promise<
        ResultType<BulkPrioritySuccess, ArtifactPriorityMutationError>
      > => {
        const lockedRows = await lockArtifactPriorityRows(
          tx,
          uniqueIds,
          organizationId,
          ArtifactType.DOCUMENT
        );

        const foundIds = new Set(lockedRows.map((row) => row.id));
        const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
        if (missingIds.length > 0) {
          return Result.err(missingArtifactsFailure(missingIds));
        }

        const stalePriorities = collectStalePriorities(
          lockedRows,
          expectedPriorityById,
          priority
        );
        if (stalePriorities.length > 0) {
          return Result.err(stalePriorityConflict(stalePriorities));
        }

        const rowsById = new Map(lockedRows.map((row) => [row.id, row]));
        const requestedRows = uniqueIds.flatMap((id): LockedPriorityRow[] => {
          const row = rowsById.get(id);
          return row ? [row] : [];
        });
        const { changedIds, beforePriorities } = await writePriorityChanges(
          tx,
          requestedRows,
          priority,
          organizationId,
          ArtifactType.DOCUMENT
        );

        return Result.ok({
          updatedIds: uniqueIds,
          changedIds,
          beforePriorities,
        });
      }
    );
  },

  batchUpdatePriorityPerItem(
    documentIds: string[],
    priority: Priority | null,
    organizationId: string,
    expectedPriorityById?: ExpectedPriorityById,
    artifactType: PriorityWritableArtifactType = ArtifactType.DOCUMENT
  ): Promise<BulkPriorityPerItemSuccess> {
    const uniqueIds = [...new Set(documentIds)];

    return withDb.tx(async (tx): Promise<BulkPriorityPerItemSuccess> => {
      const lockedRows = await lockArtifactPriorityRows(
        tx,
        uniqueIds,
        organizationId,
        artifactType
      );
      const rowsById = new Map(lockedRows.map((row) => [row.id, row]));
      const staleById = new Map(
        collectStalePriorities(lockedRows, expectedPriorityById, priority).map(
          (stale) => [stale.documentId, stale]
        )
      );

      const resultsById = new Map<string, BatchItemResult>();
      const appliedRows: LockedPriorityRow[] = [];
      for (const id of uniqueIds) {
        const row = rowsById.get(id);
        if (!row) {
          resultsById.set(
            id,
            batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
          );
          continue;
        }
        const stale = staleById.get(id);
        if (stale) {
          resultsById.set(
            id,
            batchItemFailed(id, BatchItemFailureCode.StalePriority, stale)
          );
          continue;
        }

        resultsById.set(id, batchItemApplied(id));
        appliedRows.push(row);
      }

      const { changedIds, beforePriorities } = await writePriorityChanges(
        tx,
        appliedRows,
        priority,
        organizationId,
        artifactType
      );

      return { resultsById, changedIds, beforePriorities };
    });
  },

  batchUpdatePriorityPerItemRecorded(input: {
    artifactIds: string[];
    artifactType: Exclude<
      PriorityWritableArtifactType,
      typeof ArtifactType.DOCUMENT
    >;
    priority: Priority | null;
    organizationId: string;
    expectedPriorityById?: ExpectedPriorityById;
    recordWrite: RecordWriteInTransaction<BulkPriorityPerItemSuccess>;
  }): Promise<BulkPriorityPerItemSuccess> {
    return withDb.tx(async (tx): Promise<BulkPriorityPerItemSuccess> => {
      const written =
        await artifactBulkPriorityService.batchUpdatePriorityPerItem(
          input.artifactIds,
          input.priority,
          input.organizationId,
          input.expectedPriorityById,
          input.artifactType
        );
      await input.recordWrite(tx, written);
      return written;
    });
  },

  updatePriority(
    input: UpdateArtifactPriorityInput
  ): Promise<
    ResultType<UpdateArtifactPrioritySuccess, ArtifactPriorityMutationError>
  > {
    const { artifactId, artifactType, organizationId, priority } = input;
    if (!isUuid(artifactId)) {
      return Promise.resolve(Result.err(artifactNotFoundFailure(artifactId)));
    }

    return withDb.tx(
      async (
        tx
      ): Promise<
        ResultType<UpdateArtifactPrioritySuccess, ArtifactPriorityMutationError>
      > => {
        const lockedRows = await lockArtifactPriorityRows(
          tx,
          [artifactId],
          organizationId,
          artifactType
        );
        const [row] = lockedRows;
        if (!row) {
          return Result.err(artifactNotFoundFailure(artifactId));
        }

        const stalePriorities = collectStalePriorities(
          lockedRows,
          input.expectedPriority === undefined
            ? undefined
            : { [artifactId]: input.expectedPriority },
          priority
        );
        if (stalePriorities.length > 0) {
          return Result.err(stalePriorityConflict(stalePriorities));
        }

        const { changedIds } = await writePriorityChanges(
          tx,
          lockedRows,
          priority,
          organizationId,
          artifactType
        );
        return Result.ok({
          changed: changedIds.length > 0,
          beforePriority: row.priority,
        });
      }
    );
  },
};

function collectStalePriorities(
  rows: LockedPriorityRow[],
  expectedPriorityById: ExpectedPriorityById | undefined,
  priority: Priority | null
): ArtifactPriorityMutationStalePriority[] {
  if (!expectedPriorityById) {
    return [];
  }

  return rows.flatMap((row): ArtifactPriorityMutationStalePriority[] => {
    if (!Object.hasOwn(expectedPriorityById, row.id)) {
      return [];
    }
    const expectedPriority = expectedPriorityById[row.id];
    return isStaleExpectation(row.priority, priority, expectedPriority)
      ? [
          {
            documentId: row.id,
            currentPriority: row.priority,
            expectedPriority,
          },
        ]
      : [];
  });
}

function lockArtifactPriorityRows(
  tx: TransactionClient,
  documentIds: string[],
  organizationId: string,
  artifactType: PriorityWritableArtifactType
): Promise<LockedPriorityRow[]> {
  if (documentIds.length === 0) {
    return Promise.resolve([]);
  }
  const documentIdSql = Prisma.join(
    documentIds.map((documentId) => Prisma.sql`${documentId}::uuid`)
  );

  return tx.$queryRaw<LockedPriorityRow[]>(Prisma.sql`
    SELECT "id", "priority"
    FROM "artifacts"
    WHERE "id" IN (${documentIdSql})
      AND "organization_id" = ${organizationId}::uuid
      AND "type" = ${artifactType}::"ArtifactType"
      ${detailRowPredicate(artifactType)}${frozenTemplatePredicate(artifactType)}
    ORDER BY "id" ASC
    FOR NO KEY UPDATE
  `);
}

function missingArtifactsFailure(
  missingIds: string[]
): ArtifactPriorityMutationError {
  return {
    status: Status.BadRequest,
    code: ArtifactPriorityMutationErrorCode.ArtifactsNotFound,
    message: `Invalid artifact IDs: ${missingIds.join(", ")} not found in organization`,
    details: {
      missingDocuments: missingIds.map((documentId) => ({ documentId })),
    },
  };
}

function artifactNotFoundFailure(
  artifactId: string
): ArtifactPriorityMutationError {
  return {
    status: Status.NotFound,
    code: ArtifactPriorityMutationErrorCode.ArtifactsNotFound,
    message: `Artifact ${artifactId} not found in organization`,
    details: { missingDocuments: [{ documentId: artifactId }] },
  };
}

export type BulkPriorityPerItemSuccess = {
  resultsById: Map<string, BatchItemResult>;
  changedIds: string[];
  beforePriorities: Map<string, Priority | null>;
};

async function writePriorityChanges(
  tx: TransactionClient,
  rows: LockedPriorityRow[],
  priority: Priority | null,
  organizationId: string,
  artifactType: PriorityWritableArtifactType
): Promise<{
  changedIds: string[];
  beforePriorities: Map<string, Priority | null>;
}> {
  const changed = rows.filter((row) => row.priority !== priority);
  const changedIds = changed.map((row) => row.id);
  const beforePriorities = new Map<string, Priority | null>(
    changed.map((row) => [row.id, row.priority])
  );

  if (changedIds.length > 0) {
    await tx.artifact.updateMany({
      where: { id: { in: changedIds }, organizationId, type: artifactType },
      data: { priority },
    });
  }

  return { changedIds, beforePriorities };
}

function detailRowPredicate(
  artifactType: PriorityWritableArtifactType
): Prisma.Sql {
  const predicates: Record<PriorityWritableArtifactType, Prisma.Sql> = {
    [ArtifactType.DOCUMENT]: Prisma.sql``,
    [ArtifactType.BRANCH]: Prisma.sql`AND EXISTS (
      SELECT 1 FROM "branch_detail"
      WHERE "branch_detail"."artifact_id" = "artifacts"."id"
    )`,
    [ArtifactType.SESSION]: Prisma.sql`AND EXISTS (
      SELECT 1 FROM "session_detail"
      WHERE "session_detail"."artifact_id" = "artifacts"."id"
    )`,
  };
  return predicates[artifactType];
}

function frozenTemplatePredicate(
  artifactType: PriorityWritableArtifactType
): Prisma.Sql {
  return artifactType === ArtifactType.DOCUMENT
    ? notFrozenTemplateSql()
    : Prisma.sql``;
}

export const PRIORITY_ARTIFACT_TYPE_BY_BATCH_KIND: Readonly<
  Record<BatchPriorityArtifactKind, PriorityWritableArtifactType>
> = {
  [BatchPriorityArtifactKind.Document]: ArtifactType.DOCUMENT,
  [BatchPriorityArtifactKind.Session]: ArtifactType.SESSION,
  [BatchPriorityArtifactKind.Branch]: ArtifactType.BRANCH,
};
