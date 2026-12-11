import "server-only";

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { MoveArtifactRequest } from "@repo/api/src/types/project-artifact-move";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import {
  checkExpectedOrder,
  lockProjectRank,
  type MoveArtifactError,
  resolveInsertIndex,
  STACK_RANK_GAP,
} from "@/app/documents/document-sort-order";
import { notFrozenTemplateWhere } from "@/app/documents/frozen-template";
import { documentWhere } from "@/lib/artifact-adapters";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export const documentMoveService = {
  reorder(
    projectId: string,
    documentIds: string[],
    organizationId: string
  ): Promise<string[]> {
    if (documentIds.length === 0) {
      return Promise.resolve([]);
    }

    const uniqueIds = [...new Set(documentIds)];

    return withDb.tx(async (tx) => {
      const artifacts = await tx.artifact.findMany({
        where: documentWhere({
          id: { in: uniqueIds },
          projectId,
          organizationId,
        }),
        select: { id: true },
      });

      if (artifacts.length !== uniqueIds.length) {
        const foundIds = new Set(artifacts.map((a: { id: string }) => a.id));
        const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
        throw new Error(
          `Invalid artifact IDs for project ${projectId}: ${missingIds.join(", ")} not found in organization`
        );
      }

      const valueRows = uniqueIds.map(
        (id, index) => Prisma.sql`(${id}::uuid, ${index * STACK_RANK_GAP}::int)`
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "artifacts"
        SET "sort_order" = data.new_order
        FROM (VALUES ${Prisma.join(valueRows)}) AS data(id, new_order)
        WHERE "artifacts"."id" = data.id
          AND "artifacts"."organization_id" = ${organizationId}::uuid
          AND "artifacts"."project_id" = ${projectId}::uuid
          AND "artifacts"."type" = ${ArtifactType.Document}::"ArtifactType"
      `);

      return uniqueIds;
    });
  },

  moveArtifact(
    projectId: string,
    organizationId: string,
    input: MoveArtifactRequest,
    recordMoved?: RecordWriteInTransaction<{
      newSortOrder: number;
      positionChanged: boolean;
    }>
  ): Promise<Result<{ newSortOrder: number }, MoveArtifactError>> {
    return withDb.tx(async (tx) => {
      await lockProjectRank(tx, projectId);

      const orderedRoots = await tx.artifact.findMany({
        where: documentWhere({
          projectId,
          organizationId,
          AND: [notFrozenTemplateWhere()],
        }),
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }, { id: "asc" }],
        select: { id: true },
      });
      const ids = orderedRoots.map((row) => row.id);

      const precondition = checkExpectedOrder(ids, input.expectedOrder);
      if (!precondition.ok) {
        return precondition;
      }

      if (!ids.includes(input.artifactId)) {
        return Result.err({
          status: Status.NotFound,
          message: `Artifact ${input.artifactId} not found in project ${projectId}`,
        });
      }
      const indexResult = resolveInsertIndex(ids, input, projectId);
      if (!indexResult.ok) {
        return indexResult;
      }
      const insertIndex = indexResult.value;

      const withoutTarget = ids.filter((id) => id !== input.artifactId);
      const newOrder = [
        ...withoutTarget.slice(0, insertIndex),
        input.artifactId,
        ...withoutTarget.slice(insertIndex),
      ];

      await documentMoveService.reorder(projectId, newOrder, organizationId);

      const moved = { newSortOrder: insertIndex * STACK_RANK_GAP };
      await recordMoved?.(tx, {
        ...moved,
        positionChanged: newOrder.some((id, index) => id !== ids[index]),
      });
      return Result.ok(moved);
    });
  },
};
