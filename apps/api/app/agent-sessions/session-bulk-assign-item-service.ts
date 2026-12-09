import {
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
  batchItemProjectClearResult,
} from "@repo/api/src/types/batch-mutation-result";
import { Result, Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import {
  type BulkAssignChange,
  type BulkAssignSessionsInput,
  bulkAssignWhere,
  type RecordBulkAssignReceipt,
  sessionWriteService,
} from "./session-write-service";
import { AgentSessionBulkAssignField } from "./write-contract";

export const sessionBulkAssignItemService = {
  async bulkAssign(
    input: BulkAssignSessionsInput,
    recordReceipt?: RecordBulkAssignReceipt
  ): Promise<Result<BulkAssignPerItemResult>> {
    const ids = [...new Set(input.sessionIds)];
    const outcome = await sessionWriteService.commitBulkAssignment(
      input,
      recordReceipt
    );
    if (outcome.ok) {
      const { changes } = outcome.value;
      return Result.ok({
        results:
          input.field === AgentSessionBulkAssignField.Project &&
          input.value === null
            ? projectClearResults(changes)
            : resultsFor(ids, batchItemApplied),
        changes,
      });
    }
    if (outcome.error !== Status.NotFound) {
      return Result.err(outcome.error);
    }

    const reachableIds = await readReachableSessionIds(input, ids);
    return Result.ok({
      results: resultsFor(ids, (id) =>
        reachableIds.has(id)
          ? batchItemFailed(id, BatchItemFailureCode.BatchRefused)
          : batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
      ),
      changes: [],
    });
  },
};

export type BulkAssignPerItemResult = {
  results: Map<string, BatchItemResult>;
  changes: BulkAssignChange[];
};

async function readReachableSessionIds(
  input: BulkAssignSessionsInput,
  ids: string[]
): Promise<Set<string>> {
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: bulkAssignWhere(input.organizationId, ids),
      select: { id: true },
    })
  );
  return new Set(rows.map((row) => row.id));
}

function resultsFor(
  ids: readonly string[],
  decide: (id: string) => BatchItemResult
): Map<string, BatchItemResult> {
  const results = new Map<string, BatchItemResult>();
  for (const id of ids) {
    results.set(id, decide(id));
  }
  return results;
}

function projectClearResults(
  changes: readonly BulkAssignChange[]
): Map<string, BatchItemResult> {
  return new Map(
    changes.map(({ artifactId, before }) => [
      artifactId,
      batchItemProjectClearResult(artifactId, before),
    ])
  );
}
