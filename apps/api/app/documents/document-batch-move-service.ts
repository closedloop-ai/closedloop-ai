import { ArtifactType } from "@repo/api/src/types/artifact";
import type { BatchItemResult } from "@repo/api/src/types/batch-mutation-result";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import {
  computeNextSortOrder,
  STACK_RANK_GAP,
} from "@/app/documents/document-sort-order";
import type { BatchProjectChange } from "@/lib/artifact-activity-capture";
import { batchResultsByFound } from "@/lib/batch-mutation-response";
import { notFrozenTemplateSql } from "./frozen-template";

export type BatchMoveDocumentsSuccess = {
  movedIds: string[];
  projectChanges: BatchProjectChange[];
};

export const documentBatchMoveService = {
  batchMove(
    documentIds: string[],
    targetProjectId: string | null,
    organizationId: string
  ): Promise<Result<BatchMoveDocumentsSuccess>> {
    const uniqueIds = [...new Set(documentIds)];

    if (uniqueIds.length === 0) {
      return Promise.resolve(Result.ok({ movedIds: [], projectChanges: [] }));
    }

    return withDb.tx(async (tx): Promise<Result<BatchMoveDocumentsSuccess>> => {
      const locked = await authorizeMoveAndLockRows(
        tx,
        uniqueIds,
        targetProjectId,
        organizationId
      );

      if (!locked.ok) {
        return locked;
      }

      const artifacts = locked.value;

      if (artifacts.length !== uniqueIds.length) {
        return Result.err(Status.NotFound);
      }

      const projectChanges = await applyMove(
        tx,
        artifacts,
        uniqueIds,
        targetProjectId,
        organizationId
      );

      return Result.ok({ movedIds: uniqueIds, projectChanges });
    });
  },

  batchMovePerItem(
    documentIds: string[],
    targetProjectId: string | null,
    organizationId: string
  ): Promise<Result<BatchMoveDocumentsPerItemSuccess>> {
    const uniqueIds = [...new Set(documentIds)];

    if (uniqueIds.length === 0) {
      return Promise.resolve(
        Result.ok({ results: new Map(), projectChanges: [] })
      );
    }

    return withDb.tx(
      async (tx): Promise<Result<BatchMoveDocumentsPerItemSuccess>> => {
        const locked = await authorizeMoveAndLockRows(
          tx,
          uniqueIds,
          targetProjectId,
          organizationId
        );

        if (!locked.ok) {
          return locked;
        }

        const artifacts = locked.value;
        const foundIds = new Set(artifacts.map((artifact) => artifact.id));

        const results = batchResultsByFound(uniqueIds, foundIds);

        const movableIds = uniqueIds.filter((id) => foundIds.has(id));
        if (movableIds.length === 0) {
          return Result.ok({ results, projectChanges: [] });
        }

        const projectChanges = await applyMove(
          tx,
          artifacts,
          movableIds,
          targetProjectId,
          organizationId
        );

        return Result.ok({ results, projectChanges });
      }
    );
  },
};

type LockedMoveRow = { id: string; projectId: string | null };

function lockDocumentRowsForMove(
  tx: TransactionClient,
  documentIds: string[],
  organizationId: string
): Promise<LockedMoveRow[]> {
  const documentIdSql = Prisma.join(
    documentIds.map((documentId) => Prisma.sql`${documentId}::uuid`)
  );
  return tx.$queryRaw<LockedMoveRow[]>(Prisma.sql`
    SELECT "id", "project_id" AS "projectId"
    FROM "artifacts"
    WHERE "id" IN (${documentIdSql})
      AND "organization_id" = ${organizationId}::uuid
      AND "type" = ${ArtifactType.Document}::"ArtifactType"
      ${notFrozenTemplateSql()}
    ORDER BY "id" ASC
    FOR NO KEY UPDATE
  `);
}

async function applyMove(
  tx: TransactionClient,
  lockedRows: LockedMoveRow[],
  orderedIds: string[],
  targetProjectId: string | null,
  organizationId: string
): Promise<BatchProjectChange[]> {
  if (targetProjectId === null) {
    await tx.artifact.updateMany({
      where: {
        id: { in: orderedIds },
        organizationId,
        type: ArtifactType.Document,
      },
      data: { projectId: null, sortOrder: null },
    });
  } else {
    await writeMoveToProject(tx, orderedIds, targetProjectId, organizationId);
  }

  const writtenIds = new Set(orderedIds);
  return lockedRows
    .filter((artifact) => writtenIds.has(artifact.id))
    .map((artifact) => ({
      artifactId: artifact.id,
      before: artifact.projectId,
      after: targetProjectId,
    }));
}

async function writeMoveToProject(
  tx: TransactionClient,
  orderedIds: string[],
  targetProjectId: string,
  organizationId: string
): Promise<void> {
  const destStart = await computeNextSortOrder(
    tx,
    organizationId,
    targetProjectId
  );
  const valueRows = orderedIds.map(
    (id, index) =>
      Prisma.sql`(${id}::uuid, ${destStart + index * STACK_RANK_GAP}::int)`
  );
  await tx.$executeRaw(Prisma.sql`
    UPDATE "artifacts"
    SET "project_id" = ${targetProjectId}::uuid,
        "sort_order" = data.new_order
    FROM (VALUES ${Prisma.join(valueRows)}) AS data(id, new_order)
    WHERE "artifacts"."id" = data.id
      AND "artifacts"."organization_id" = ${organizationId}::uuid
      AND "artifacts"."type" = ${ArtifactType.Document}::"ArtifactType"
  `);
}

export type BatchMoveDocumentsPerItemSuccess = {
  results: Map<string, BatchItemResult>;
  projectChanges: BatchProjectChange[];
};

async function authorizeMoveAndLockRows(
  tx: TransactionClient,
  uniqueIds: string[],
  targetProjectId: string | null,
  organizationId: string
): Promise<Result<LockedMoveRow[]>> {
  if (targetProjectId !== null) {
    const targetProject = await tx.project.findFirst({
      where: { id: targetProjectId, organizationId },
      select: { id: true },
    });

    if (!targetProject) {
      return Result.err(Status.BadRequest);
    }
  }

  return Result.ok(
    await lockDocumentRowsForMove(tx, uniqueIds, organizationId)
  );
}
