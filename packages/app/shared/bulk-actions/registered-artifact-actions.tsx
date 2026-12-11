"use client";

import {
  ArtifactBulkAction,
  type ArtifactBulkAction as ArtifactBulkActionValue,
} from "@repo/api/src/types/artifact-bulk-action";
import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  type TableBulkActionDescriptor,
  TableBulkActionMenu,
  type TableBulkActionOption,
  TableBulkActionUndo,
  type TableBulkCommandDescriptor,
  type TableBulkPickerDescriptor,
  type TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { FAVORITE_STAR_SELECTED_CLASS } from "@repo/design-system/lib/favorite-star";
import { StarIcon, UserRoundIcon } from "lucide-react";
import { watchSignedInIdentity } from "../auth/signed-in-identity";
import { UNASSIGNED_ASSIGNEE_LABEL } from "../lib/user-utils";
import {
  batchMutationSelectionOutcome,
  undoableAppliedIds,
} from "./batch-mutation-selection";
import { BULK_OWNER_ACTION_LABEL } from "./bulk-selection-copy";
import {
  applicableBulkSelection,
  confirmOrRunBulkAction,
} from "./bulk-selection-execution";
import {
  BULK_FIELD_UNDO_KIND,
  bulkUndoAction,
  toastBulkResult,
} from "./bulk-undo";
import type { MixedBulkActionRequest } from "./mixed-action-confirmation";
import {
  favoriteCompletion,
  fieldCompletion,
  type RegisteredActionCompletion,
  type RegisteredBulkUndo,
  registeredUndoCalls,
} from "./registered-action-completion";
import type { ArtifactBulkActionEntry, ArtifactBulkExecutor } from "./registry";

export function descriptorBulkExecutor(
  descriptor: TableBulkActionDescriptor,
  selection: TableBulkSelectionControls
): ArtifactBulkExecutor {
  return async (rows, value) => {
    const ids = rows.map((row) => row.id);
    if (descriptor.kind === "command") {
      descriptor.onSelect(ids, selection);
      return {
        results: ids.map((id) =>
          batchItemFailed(id, BatchItemFailureCode.OutcomeUnknown)
        ),
        transactionIds: [],
      };
    }
    const option = descriptor.options.find(
      (candidate) => bulkOptionValue(candidate) === value
    );
    let reportedResult:
      | { appliedIds: readonly string[]; failedIds: readonly string[] }
      | undefined;
    const applied = option
      ? await descriptor.onSelect(ids, option, {
          ...selection,
          reportResult: (result) => {
            reportedResult = result;
          },
        })
      : false;
    return {
      results: descriptorExecutionResults(ids, applied, reportedResult),
      transactionIds: [],
    };
  };
}

export function registeredArtifactDescriptors(input: {
  managedActions?: readonly ArtifactBulkActionValue[];
  entries: readonly ArtifactBulkActionEntry[];
  presentations: Partial<
    Record<ArtifactBulkActionValue, TableBulkActionDescriptor>
  >;
  extras?: readonly TableBulkActionDescriptor[];
  favoriteIds: ReadonlySet<string>;
  users: readonly User[];
  onCommitted: BulkCommitHandler;
  undo?: RegisteredBulkUndo;
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean;
}): TableBulkActionDescriptor[] {
  const host: SettleHost = { onCommitted: input.onCommitted, undo: input.undo };
  return input.entries.flatMap((entry) => {
    if (entry.id === ArtifactBulkAction.ChangeFavorite) {
      const presentation =
        input.presentations[ArtifactBulkAction.ChangeFavorite];
      return [
        presentation?.kind === "command"
          ? registryCommandDescriptor(
              entry,
              presentation,
              input.onMixedSelection
            )
          : (presentation ??
            favoriteDescriptor(
              entry,
              input.favoriteIds,
              host,
              input.onMixedSelection
            )),
      ];
    }
    if (entry.id === ArtifactBulkAction.ChangeOwner) {
      return [
        ownerDescriptor(entry, input.users, host, input.onMixedSelection),
      ];
    }
    const descriptor =
      input.presentations[entry.id as ArtifactBulkActionValue] ??
      input.extras?.find((extra) => extra.id === entry.id);
    if (descriptor?.kind === "picker") {
      return [
        registryPickerDescriptor(
          entry,
          descriptor,
          host,
          input.onMixedSelection,
          input.managedActions?.includes(
            entry.id as ArtifactBulkActionValue
          ) === true
        ),
      ];
    }
    if (descriptor?.kind === "command") {
      return [
        registryCommandDescriptor(entry, descriptor, input.onMixedSelection),
      ];
    }
    return descriptor ? [descriptor] : [];
  });
}

function registryCommandDescriptor(
  entry: ArtifactBulkActionEntry,
  descriptor: Extract<TableBulkActionDescriptor, { kind: "command" }>,
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean
): TableBulkActionDescriptor {
  return {
    ...descriptor,
    onSelect: (
      _ids: readonly string[],
      selection: TableBulkSelectionControls
    ) => {
      Promise.resolve(
        confirmOrRunRegisteredAction(
          entry,
          descriptor.label,
          selection,
          () => {
            descriptor.onSelect(
              entry.supportedIds,
              applicableBulkSelection(entry.partition, selection)
            );
            return Promise.resolve(true);
          },
          onMixedSelection
        )
      ).catch(() => undefined);
    },
  };
}

function registryPickerDescriptor(
  entry: ArtifactBulkActionEntry,
  descriptor: Extract<TableBulkActionDescriptor, { kind: "picker" }>,
  host: SettleHost,
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean,
  managed = false
): TableBulkActionDescriptor {
  return {
    ...descriptor,
    render:
      descriptor.render && entry.supportedIds.length > 0
        ? (context) =>
            descriptor.render?.({ ...context, rowIds: entry.supportedIds })
        : undefined,
    railRender:
      descriptor.railRender && entry.supportedIds.length > 0
        ? (context) =>
            descriptor.railRender?.({ ...context, rowIds: entry.supportedIds })
        : unsupportedSelectionMenu(descriptor),
    onSelect: (_ids, option, selection) =>
      confirmOrRunRegisteredAction(
        entry,
        descriptor.label,
        selection,
        () => {
          if (managed || descriptor.canRetrySelection) {
            return Promise.resolve(
              descriptor.onSelect(
                entry.supportedIds,
                option,
                applicableBulkSelection(entry.partition, selection)
              )
            );
          }
          return settleRegisteredArtifactAction(
            entry,
            bulkOptionValue(option),
            selection,
            host.onCommitted,
            fieldCompletionFor(entry, option),
            host.undo
          );
        },
        onMixedSelection
      ),
  };
}

function unsupportedSelectionMenu(
  descriptor: TableBulkPickerDescriptor
): TableBulkPickerDescriptor["railRender"] {
  if (
    !descriptor.railRender ||
    descriptor.search ||
    descriptor.onCreateOption ||
    descriptor.options.length === 0
  ) {
    return undefined;
  }
  return ({ selectOption }) => (
    <TableBulkActionMenu
      disabled={descriptor.isPending}
      icon={descriptor.icon}
      label={descriptor.label}
      options={descriptor.options}
      selectOption={selectOption}
    />
  );
}

function favoriteDescriptor(
  entry: ArtifactBulkActionEntry,
  favoriteIds: ReadonlySet<string>,
  host: SettleHost,
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean
): TableBulkActionDescriptor {
  const allFavorite = entry.supportedIds.every((id) => favoriteIds.has(id));
  const capturedEntry = favoriteUndoEntry(entry, favoriteIds);
  const presentation = {
    icon: (
      <StarIcon
        className={allFavorite ? FAVORITE_STAR_SELECTED_CLASS : undefined}
        fill={allFavorite ? "currentColor" : "none"}
      />
    ),
    id: ArtifactBulkAction.ChangeFavorite,
    kind: "command",
    label: "Favorite",
    pressed: allFavorite,
    undo: registeredUndoSupport(
      capturedEntry,
      ArtifactBulkAction.ChangeFavorite
    ),
  } satisfies Omit<TableBulkCommandDescriptor, "onSelect">;
  return {
    ...presentation,
    onSelect: (
      _ids: readonly string[],
      selection: TableBulkSelectionControls
    ) => {
      Promise.resolve(
        confirmOrRunRegisteredAction(
          entry,
          presentation.label,
          selection,
          () =>
            settleRegisteredArtifactAction(
              capturedEntry,
              !allFavorite,
              selection,
              host.onCommitted,
              favoriteCompletion(!allFavorite),
              host.undo
            ),
          onMixedSelection
        )
      ).catch(() => undefined);
    },
  };
}

function ownerDescriptor(
  entry: ArtifactBulkActionEntry,
  users: readonly User[],
  host: SettleHost,
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean
): TableBulkActionDescriptor {
  const presentation = {
    emptyLabel: "No matches",
    icon: <UserRoundIcon />,
    id: ArtifactBulkAction.ChangeOwner,
    kind: "picker",
    label: BULK_OWNER_ACTION_LABEL,
    options: [
      { id: "", label: UNASSIGNED_ASSIGNEE_LABEL },
      ...users.map((user) => ({ id: user.id, label: user.name })),
    ],
    undo: registeredUndoSupport(entry, ArtifactBulkAction.ChangeOwner),
  } satisfies Omit<TableBulkPickerDescriptor, "onSelect">;
  return {
    ...presentation,
    onSelect: (
      _ids: readonly string[],
      option: TableBulkActionOption,
      selection: TableBulkSelectionControls
    ) =>
      confirmOrRunRegisteredAction(
        entry,
        presentation.label,
        selection,
        () =>
          settleRegisteredArtifactAction(
            entry,
            option.id || null,
            selection,
            host.onCommitted,
            fieldCompletion(option.label, BULK_FIELD_UNDO_KIND.owner),
            host.undo
          ),
        onMixedSelection
      ),
  };
}

function confirmOrRunRegisteredAction(
  entry: ArtifactBulkActionEntry,
  actionLabel: string,
  selection: TableBulkSelectionControls,
  execute: () => Promise<boolean>,
  onMixedSelection?: (request: MixedBulkActionRequest) => boolean
): Promise<boolean> | boolean {
  return confirmOrRunBulkAction(
    entry.partition,
    actionLabel,
    selection,
    execute,
    onMixedSelection
  );
}

export async function settleRegisteredArtifactAction(
  entry: ArtifactBulkActionEntry,
  value: string | boolean | null,
  selection: TableBulkSelectionControls,
  onCommitted: BulkCommitHandler,
  completion?: RegisteredActionCompletion,
  undo?: RegisteredBulkUndo
): Promise<boolean> {
  const generation = selection.getGeneration?.();
  const identity = watchSignedInIdentity();
  const isCurrent = () =>
    identity.isCurrent() && selection.getGeneration?.() === generation;
  const action = entry.id as ArtifactBulkActionValue;
  try {
    const execution = await Promise.resolve()
      .then(() => entry.execute(value))
      .catch(() => undefined);
    if (!identity.isCurrent()) {
      return false;
    }
    if (!execution) {
      toast.error(
        completion?.failure ??
          BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.OutcomeUnknown]
      );
      return false;
    }
    const outcome = batchMutationSelectionOutcome(
      execution.results,
      entry.supportedIds
    );
    const converged = await Promise.resolve()
      .then(() => onCommitted(outcome.appliedIds, action))
      .then(
        () => true,
        () => false
      );
    if (!identity.isCurrent()) {
      return false;
    }
    if (!converged) {
      toast.error(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.OutcomeUnknown]
      );
      return false;
    }
    const applied = outcome.appliedIds.length;
    const failed = outcome.failedIds.length;
    const undoAction = bulkUndoAction(
      undo?.run,
      registeredUndoCalls({
        entry,
        action,
        undoKind: completion?.undoKind,
        appliedIds: undoableAppliedIds(execution.results, outcome.appliedIds),
        value,
        transactionIds: execution.transactionIds,
      }),
      () => undo?.refresh(outcome.appliedIds)
    );
    if (outcome.failureCode && completion && applied > 0) {
      toastBulkResult(
        "warning",
        completion.partial(applied, failed),
        undoAction
      );
    } else if (outcome.failureCode) {
      toast.error(
        completion?.failure ??
          execution.failureMessage ??
          BATCH_ITEM_FAILURE_MESSAGE[outcome.failureCode]
      );
    } else if (completion) {
      toastBulkResult("success", completion.success(applied), undoAction);
    }
    if (!isCurrent()) {
      return false;
    }
    const remaining = new Set([
      ...outcome.failedIds,
      ...(entry.partition?.inapplicableRows.map((row) => row.id) ?? []),
    ]);
    const retainedIds = (
      entry.partition?.selectedRows.map((row) => row.id) ?? entry.supportedIds
    ).filter((id) => remaining.has(id));
    if (retainedIds.length > 0) {
      selection.retain(retainedIds);
    } else {
      selection.clear();
    }
    return failed === 0;
  } finally {
    identity.dispose();
  }
}

function descriptorExecutionResults(
  ids: readonly string[],
  applied: boolean,
  reportedResult?: {
    appliedIds: readonly string[];
    failedIds: readonly string[];
  }
) {
  if (!reportedResult) {
    return ids.map((id) =>
      applied
        ? batchItemApplied(id)
        : batchItemFailed(id, BatchItemFailureCode.OutcomeUnknown)
    );
  }
  const appliedIds = new Set(reportedResult.appliedIds);
  const failedIds = new Set(reportedResult.failedIds);
  return ids.map((id) =>
    appliedIds.has(id) && !failedIds.has(id)
      ? batchItemApplied(id)
      : batchItemFailed(id, BatchItemFailureCode.OutcomeUnknown)
  );
}

type BulkCommitHandler = (
  ids: readonly string[],
  action: ArtifactBulkActionValue
) => void | Promise<void>;

function bulkOptionValue(option: TableBulkActionOption) {
  return option.value === undefined ? option.id : option.value;
}

type SettleHost = { onCommitted: BulkCommitHandler; undo?: RegisteredBulkUndo };

function fieldCompletionFor(
  entry: ArtifactBulkActionEntry,
  option: TableBulkActionOption
): RegisteredActionCompletion | undefined {
  if (entry.id === ArtifactBulkAction.ChangeStatus) {
    return fieldCompletion(option.label, BULK_FIELD_UNDO_KIND.status);
  }
  if (entry.id === ArtifactBulkAction.ChangePriority) {
    return fieldCompletion(option.label, BULK_FIELD_UNDO_KIND.priority);
  }
  return undefined;
}

export function registeredUndoSupport(
  entry: ArtifactBulkActionEntry,
  action: ArtifactBulkActionValue
): TableBulkActionUndo {
  return entry.partition?.applicableRows.every(
    (row) => row.prior?.[action] !== undefined
  )
    ? TableBulkActionUndo.Supported
    : TableBulkActionUndo.NotImplemented;
}

function favoriteUndoEntry(
  entry: ArtifactBulkActionEntry,
  favoriteIds: ReadonlySet<string>
): ArtifactBulkActionEntry {
  if (!entry.partition) {
    return entry;
  }
  return {
    ...entry,
    partition: {
      ...entry.partition,
      applicableRows: entry.partition.applicableRows.map((row) => ({
        ...row,
        prior: {
          ...row.prior,
          [ArtifactBulkAction.ChangeFavorite]: favoriteIds.has(row.id),
        },
      })),
    },
  };
}
