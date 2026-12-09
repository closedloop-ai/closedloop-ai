import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import {
  type BulkUndoAction,
  bulkUndoCalls,
  toastBulkResult,
} from "../../shared/bulk-actions/bulk-undo";
import {
  appliedTagMessage,
  appliedTagPartialMessage,
  removedTagMessage,
  removedTagPartialMessage,
} from "./bulk-tag-labels";
import {
  BulkTagMutation,
  type BulkTagMutation as BulkTagMutationValue,
} from "./bulk-tag-mutation";

type BulkTagOption = { id: string; label: string };

export function reportBulkTagCompletion(input: {
  operation: BulkTagMutationValue;
  tag: BulkTagOption;
  noun: CountNoun | undefined;
  succeededIds: readonly string[];
  failedCount: number;
  changedCount: number;
  undoAction: BulkUndoAction | undefined;
}): void {
  const applied = input.succeededIds.length;
  if (applied === 0) {
    return;
  }
  const add = input.operation === BulkTagMutation.Add;
  if (input.failedCount === 0) {
    toastBulkResult(
      "success",
      add
        ? appliedTagMessage(input.tag.label, input.changedCount, input.noun)
        : removedTagMessage(input.tag.label, input.changedCount, input.noun),
      input.undoAction
    );
    return;
  }
  toastBulkResult(
    "warning",
    add
      ? appliedTagPartialMessage(
          input.tag.label,
          applied,
          input.failedCount,
          input.noun
        )
      : removedTagPartialMessage(
          input.tag.label,
          applied,
          input.failedCount,
          input.noun
        ),
    input.undoAction
  );
}

export function bulkTagUndoCalls(input: {
  operation: BulkTagMutationValue;
  tag: BulkTagOption;
  appliedArtifactIds: readonly string[];
  changedArtifactIds: readonly string[] | undefined;
}) {
  if (!input.changedArtifactIds) {
    return undefined;
  }
  if (
    input.operation === BulkTagMutation.Remove &&
    input.changedArtifactIds.length > BATCH_MUTATION_ENTITY_LIMIT
  ) {
    return undefined;
  }
  return bulkUndoCalls(
    input.operation === BulkTagMutation.Add
      ? UndoMutationKind.ArtifactBulkTagApply
      : UndoMutationKind.ArtifactBulkTagRemove,
    {
      entity: {
        type: UndoEntityType.Artifact,
        ids: [...input.appliedArtifactIds],
      },
      priorValue: {},
      newValue: {},
      subject: { id: input.tag.id, label: input.tag.label },
      forwardChangedIds: [...input.changedArtifactIds],
    }
  );
}
