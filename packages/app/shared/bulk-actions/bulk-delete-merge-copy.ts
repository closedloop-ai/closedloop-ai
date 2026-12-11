import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { toast } from "@repo/design-system/components/ui/sonner";
import { toastMutationError } from "../query/query-client";

export function bulkDeletedMessage(count: number): string {
  return `Deleted ${count} ${count === 1 ? "item" : "items"}`;
}

/** Copy used by the shared bulk-delete confirmation and its retries. */
export function bulkDeleteConfirmationCopy(count: number) {
  return {
    title: "Items",
    itemName: `${count} ${count === 1 ? "item" : "items"}`,
  };
}

export function bulkDeletedPartialMessage(
  deleted: number,
  failed: number
): string {
  return `Deleted ${deleted} of ${deleted + failed} items. ${failed} failed.`;
}

export function mergedMessage(sourceSlug: string, targetSlug: string): string {
  return `Merged ${sourceSlug} into ${targetSlug}`;
}

export function reportMerged(
  candidates: readonly { id: string; slug: string }[],
  primaryId: string,
  secondaryId: string
): void {
  const slugOf = (id: string) =>
    candidates.find((candidate) => candidate.id === id)?.slug;
  const source = slugOf(secondaryId);
  const target = slugOf(primaryId);
  if (source && target) {
    toast.success(mergedMessage(source, target));
  }
}

export function reportBulkDelete(
  deleted: number,
  failed: number,
  failureMessage: string
): void {
  if (failed === 0) {
    toast.success(bulkDeletedMessage(deleted));
    return;
  }
  if (deleted > 0) {
    toast.warning(bulkDeletedPartialMessage(deleted, failed));
    return;
  }
  toast.error(failureMessage);
}

export function reportRowBulkDelete(outcome: {
  deletedIds: readonly string[];
  failedIds: readonly string[];
  error?: unknown;
}): void {
  if (outcome.deletedIds.length === 0 && outcome.error !== undefined) {
    toastMutationError(outcome.error);
    return;
  }
  reportBulkDelete(
    outcome.deletedIds.length,
    outcome.failedIds.length,
    BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.OutcomeUnknown]
  );
}
