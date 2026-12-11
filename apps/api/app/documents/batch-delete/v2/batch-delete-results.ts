import {
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";

export function batchDeleteResultsById(
  deletedIds: readonly string[],
  failedIds: readonly string[]
): Map<string, BatchItemResult> {
  const results = new Map<string, BatchItemResult>();
  for (const id of deletedIds) {
    results.set(id, batchItemApplied(id));
  }
  for (const id of failedIds) {
    results.set(
      id,
      batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
    );
  }
  return results;
}
