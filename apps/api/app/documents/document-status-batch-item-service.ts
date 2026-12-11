import {
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { type ArtifactStatus, IssueStatus } from "@repo/api/src/types/document";
import type { DocumentStatusTransition } from "@repo/api/src/types/document-status-mutation";
import { withDb } from "@repo/database";
import { z } from "zod";
import { githubIssueStatusMappingService } from "@/app/integrations/github/issue-sync/status-mapping-service";
import { type LockedDocumentRow, lockDocumentRows } from "./document-row-lock";
import { writeStatusChanges } from "./document-status-batch-write";
import {
  collectInvalidStatuses,
  collectStaleStatuses,
} from "./document-status-mutation-service";

export type DocumentStatusBatchItemSuccess = {
  resultsById: Map<string, BatchItemResult>;
  changedIds: string[];
  transitions: DocumentStatusTransition[];
};

export const documentStatusBatchItemService = {
  batchUpdateStatus(
    documentIds: string[],
    status: ArtifactStatus,
    organizationId: string,
    expectedStatusById?: Record<string, string>,
    actorId?: string
  ): Promise<DocumentStatusBatchItemSuccess> {
    const uniqueIds = [...new Set(documentIds)];

    return withDb.tx(async (tx): Promise<DocumentStatusBatchItemSuccess> => {
      const lockedRows = await lockDocumentRows(tx, uniqueIds, organizationId);
      const rowsById = new Map(lockedRows.map((row) => [row.id, row]));
      const invalidById = new Map(
        collectInvalidStatuses(lockedRows, status).map((invalid) => [
          invalid.documentId,
          invalid,
        ])
      );
      const staleById = new Map(
        collectStaleStatuses(lockedRows, expectedStatusById, status).map(
          (stale) => [stale.documentId, stale]
        )
      );

      const resultsById = new Map<string, BatchItemResult>();
      let appliedRows: LockedDocumentRow[] = [];
      for (const id of uniqueIds) {
        const row = rowsById.get(id);
        if (!row) {
          resultsById.set(
            id,
            batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
          );
          continue;
        }
        const invalid = invalidById.get(id);
        if (invalid) {
          resultsById.set(
            id,
            batchItemFailed(
              id,
              BatchItemFailureCode.InvalidStatusForSubtype,
              invalid
            )
          );
          continue;
        }
        const stale = staleById.get(id);
        if (stale) {
          resultsById.set(
            id,
            batchItemFailed(id, BatchItemFailureCode.StaleStatus, stale)
          );
          continue;
        }

        resultsById.set(id, batchItemApplied(id));
        appliedRows.push(row);
      }

      if (actorId) {
        appliedRows = await mappedStatusRows(
          organizationId,
          actorId,
          status,
          appliedRows,
          resultsById
        );
      }
      const { transitions, changedIds } = await writeStatusChanges(
        tx,
        appliedRows,
        status,
        organizationId
      );

      return { resultsById, changedIds, transitions };
    });
  },
};

async function mappedStatusRows(
  organizationId: string,
  actorId: string,
  status: ArtifactStatus,
  rows: LockedDocumentRow[],
  results: Map<string, BatchItemResult>
) {
  const native = z.enum(IssueStatus).safeParse(status);
  if (!native.success) {
    return rows;
  }
  const resolved = await githubIssueStatusMappingService.resolveNativeBatch(
    organizationId,
    rows.filter((row) => row.status !== status).map((row) => row.id),
    native.data
  );
  let eligible = rows.filter((row) => !resolved.failures.has(row.id));
  for (const [id, httpStatus] of resolved.failures) {
    results.set(
      id,
      batchItemFailed(id, BatchItemFailureCode.GitHubStatusMappingUnavailable, {
        status: httpStatus,
      })
    );
  }
  const queued =
    await githubIssueStatusMappingService.enqueueResolvedNativeBatch(
      organizationId,
      actorId,
      resolved.targets
    );
  if (!queued.ok) {
    for (const row of eligible.filter((row) => row.status !== status)) {
      results.set(
        row.id,
        batchItemFailed(
          row.id,
          BatchItemFailureCode.GitHubStatusMappingUnavailable,
          { status: queued.error }
        )
      );
    }
    eligible = eligible.filter((row) => row.status === status);
  }
  return eligible;
}
