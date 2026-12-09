"use client";

import {
  BATCH_ITEM_FAILURE_MESSAGE,
  type BatchMutationResponse,
} from "@repo/api/src/types/batch-mutation-result";
import type {
  UndoCommandValue,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import {
  signedInIdentityChangeCount,
  watchSignedInIdentity,
} from "@repo/app/shared/auth/signed-in-identity";
import {
  type BatchMutationSelectionOutcome,
  batchMutationSelectionOutcome,
} from "@repo/app/shared/bulk-actions/batch-mutation-selection";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  type BulkUndoAction,
  bulkFieldUndoContext,
  bulkUndoAction,
  bulkUndoCalls,
  toastBulkResult,
  useRunBulkUndo,
} from "@repo/app/shared/bulk-actions/bulk-undo";
import { toastMutationError } from "@repo/app/shared/query/query-client";
import { toast } from "@repo/design-system/components/ui/sonner";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useLayoutEffect, useRef } from "react";

export function useBulkFieldCommit() {
  const pending = useRef(false);
  const mounted = useRef(false);
  const queryClient = useContext(QueryClientContext);
  const runUndo = useRunBulkUndo();
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (input: BulkFieldCommitInput): Promise<boolean> => {
    if (pending.current) {
      return Promise.resolve(false);
    }
    pending.current = true;
    const identity = watchSignedInIdentity();
    const generation = input.selection.getGeneration?.();
    const isCurrent = () =>
      mounted.current &&
      identity.isCurrent() &&
      input.selection.getGeneration?.() === generation;
    return Promise.resolve()
      .then(input.mutation)
      .then(
        (response) => {
          if (!identity.isCurrent()) {
            return false;
          }
          const outcome = batchMutationSelectionOutcome(
            response.results,
            input.rowIds
          );
          const undoAction =
            "restore" in input.undo
              ? restoreUndoAction(input.undo.restore(outcome.appliedIds))
              : bulkUndoAction(
                  runUndo,
                  fieldUndoCalls(input.undo, outcome.appliedIds, response),
                  () =>
                    queryClient &&
                    invalidateForBulkArtifactMutation(
                      queryClient,
                      bulkReceiptFromCommittedIds(outcome.appliedIds),
                      { allLinkViews: true }
                    )
                );
          reportFieldOutcome(input, outcome, undoAction);
          if (!isCurrent()) {
            return false;
          }
          if (outcome.failureCode) {
            input.selection.retain(outcome.failedIds);
            return false;
          }
          input.selection.clear();
          return true;
        },
        (error: unknown) => {
          if (identity.isCurrent()) {
            toast.error(input.errorMessage(error));
          }
          return false;
        }
      )
      .finally(() => {
        identity.dispose();
        pending.current = false;
      });
  };
}

type BulkFieldCommitInput = {
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;
  mutation: () => Promise<BatchMutationResponse>;
  successMessage: (applied: number) => string;
  partialMessage: (applied: number, failed: number) => string;
  errorMessage: (error: unknown) => string;
  undo: BulkFieldUndo;
};

export type BulkFieldUndo =
  | {
      kind: UndoMutationKind;
      priorById: ReadonlyMap<string, UndoCommandValue>;
      value: UndoCommandValue;
    }
  | {
      restore: (
        appliedIds: readonly string[]
      ) => (() => Promise<void>) | undefined;
    };

type RegistryFieldUndo = Exclude<BulkFieldUndo, { restore: unknown }>;

function fieldUndoCalls(
  undo: RegistryFieldUndo,
  appliedIds: readonly string[],
  response: BatchMutationResponse
) {
  const context = bulkFieldUndoContext({
    appliedIds,
    priorById: undo.priorById,
    value: undo.value,
    transactionIds: response.transactionId ? [response.transactionId] : [],
  });
  return context && bulkUndoCalls(undo.kind, context);
}

function reportFieldOutcome(
  input: BulkFieldCommitInput,
  outcome: BatchMutationSelectionOutcome,
  undoAction: BulkUndoAction | undefined
): void {
  const applied = outcome.appliedIds.length;
  if (!outcome.failureCode) {
    toastBulkResult("success", input.successMessage(applied), undoAction);
    return;
  }
  if (applied > 0) {
    toastBulkResult(
      "warning",
      input.partialMessage(applied, outcome.failedIds.length),
      undoAction
    );
    return;
  }
  toast.error(BATCH_ITEM_FAILURE_MESSAGE[outcome.failureCode]);
}

function restoreUndoAction(
  restore: (() => Promise<void>) | undefined
): BulkUndoAction | undefined {
  if (!restore) {
    return undefined;
  }
  const offeredAt = signedInIdentityChangeCount();
  return {
    label: BULK_UNDO_LABEL,
    onClick: () => {
      if (signedInIdentityChangeCount() === offeredAt) {
        restore().catch(toastMutationError);
      }
    },
  };
}
