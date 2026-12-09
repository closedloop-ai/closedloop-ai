"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  BatchItemFailureCode,
  type BatchMutationResponse,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { Priority } from "@repo/api/src/types/common";
import { Status } from "@repo/api/src/types/result";
import { useBatchUpdatePriority } from "@repo/app/documents/hooks/use-documents";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  BULK_PRIORITY_ACTION_LABEL,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { BULK_FIELD_UNDO_KIND } from "@repo/app/shared/bulk-actions/bulk-undo";
import type { ArtifactBulkExecutor } from "@repo/app/shared/bulk-actions/registry";
import type { ArtifactPriorityMutationVariables } from "@repo/app/shared/hooks/use-artifact-priority-mutation";
import { usePriorityOptions } from "@repo/app/shared/hooks/use-priority-options";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import type {
  TableBulkActionDescriptor,
  TableBulkActionOption,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import {
  TableBulkActionMenu,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { isPriorityValue } from "@repo/design-system/lib/priority-order";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/vocabulary/priority-order";
import { z } from "zod";
import {
  type BulkFieldUndo,
  useBulkFieldCommit,
} from "./use-bulk-field-commit";

const FIELD_ICON = <PriorityIcon priority={Priority.Medium} size={16} />;

export function useBulkPriorityAction(
  allowNoPriority = false,
  selectedRows: readonly Pick<DocumentRowData, "id" | "priority">[] = []
): BulkPriorityDescriptor {
  const batchUpdatePriority = useBatchUpdatePriority({
    suppressDefaultErrorToast: true,
  });
  return useBulkPriorityPicker(allowNoPriority)({
    isPending: batchUpdatePriority.isPending,
    mutation: (rowIds, priority) =>
      batchUpdatePriority.mutateAsync({
        documentIds: [...rowIds],
        priority,
        surface: ArtifactStatusEditSurface.Bulk,
      }),
    undo: (priority) => ({
      kind: BULK_FIELD_UNDO_KIND.priority,
      priorById: new Map(
        selectedRows.map((row) => [row.id, row.priority ?? null])
      ),
      value: priority,
    }),
  });
}

export function useBulkPriorityPicker(
  allowNoPriority = false
): (write: BulkPriorityWrite) => BulkPriorityDescriptor {
  const priorities = usePriorityOptions();
  const commit = useBulkFieldCommit();
  const options: readonly TableBulkActionOption[] = [
    ...priorities.map((priority) => ({
      content: (
        <>
          <PriorityIcon priority={priority} size={16} />
          {PRIORITY_LABELS[priority]}
        </>
      ),
      id: priority,
      label: PRIORITY_LABELS[priority],
    })),
    ...(allowNoPriority
      ? [
          {
            id: BULK_NO_PRIORITY_OPTION_ID,
            value: null,
            label: PRIORITY_LABEL_NONE,
            content: (
              <>
                <span aria-hidden="true">
                  <GridEmptyValue />
                </span>
                {PRIORITY_LABEL_NONE}
              </>
            ),
          },
        ]
      : []),
  ];
  return (write) => priorityDescriptor(options, commit, write);
}

type BulkPriorityWrite = {
  isPending: boolean;
  mutation: (
    rowIds: readonly string[],
    priority: Priority | null
  ) => Promise<BatchMutationResponse>;
  undo: (priority: Priority | null) => BulkFieldUndo;
};

type BulkPriorityDescriptor = TableBulkActionDescriptor & {
  id: typeof BULK_PRIORITY_ACTION_ID;
};

function priorityDescriptor(
  options: readonly TableBulkActionOption[],
  commit: ReturnType<typeof useBulkFieldCommit>,
  write: BulkPriorityWrite
): BulkPriorityDescriptor {
  function select(
    rowIds: readonly string[],
    option: TableBulkActionOption,
    selection: TableBulkSelectionControls
  ): Promise<boolean> | boolean {
    if (
      option.id !== BULK_NO_PRIORITY_OPTION_ID &&
      !isPriorityValue(option.id)
    ) {
      return false;
    }
    const priority =
      option.id === BULK_NO_PRIORITY_OPTION_ID ? null : option.id;
    const label =
      priority === null ? PRIORITY_LABEL_NONE : PRIORITY_LABELS[priority];
    const count = rowIds.length;
    return commit({
      rowIds,
      selection,
      mutation: () => write.mutation(rowIds, priority),
      successMessage: (applied) => bulkFieldUpdatedMessage(applied, label),
      partialMessage: (applied, failed) =>
        bulkFieldPartialMessage(applied, failed, label),
      errorMessage: () =>
        `Could not set ${count === 1 ? "the item" : "all items"} to ${label}.`,
      undo: write.undo(priority),
    });
  }

  return {
    emptyLabel: "No priorities available",
    icon: FIELD_ICON,
    id: BULK_PRIORITY_ACTION_ID,
    isPending: write.isPending,
    kind: "picker",
    undo: TableBulkActionUndo.Supported,
    label: BULK_PRIORITY_ACTION_LABEL,
    onSelect: select,
    options,
    railRender: ({ selectOption }) => (
      <TableBulkActionMenu
        disabled={write.isPending}
        icon={FIELD_ICON}
        label={BULK_PRIORITY_ACTION_LABEL}
        options={options}
        selectOption={selectOption}
      />
    ),
    render: ({ selectOption }) => (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="h-8 text-xs"
            disabled={write.isPending}
            size="sm"
            variant="outline"
          >
            {FIELD_ICON}
            {BULK_PRIORITY_ACTION_LABEL}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" data-preserve-artifact-selection="">
          {options.map((option) => (
            <DropdownMenuItem
              key={option.id}
              onClick={async () => {
                await selectOption(option);
              }}
            >
              {option.content}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  };
}

export const BULK_PRIORITY_ACTION_ID = "bulk-priority";
export const BULK_NO_PRIORITY_OPTION_ID = "no-priority";

export type BulkPriorityRowTarget = {
  id: string;
  artifactId: string;
  priority: Priority | null;
};

type BulkPriorityRowWrite = (
  variables: ArtifactPriorityMutationVariables
) => Promise<unknown>;

export function bulkPriorityRowWrite({
  batch,
  isPending,
  targets,
  write,
}: {
  batch?: BulkPriorityBatchWrite;
  isPending: boolean;
  targets: readonly BulkPriorityRowTarget[];
  write: BulkPriorityRowWrite;
}): BulkPriorityWrite & { executor: ArtifactBulkExecutor } {
  const mutation = async (
    rowIds: readonly string[],
    priority: Priority | null
  ) => {
    const ids = new Set(rowIds);
    const selected = targets.filter((target) => ids.has(target.id));
    if (batch && selected.length <= BATCH_MUTATION_ENTITY_LIMIT) {
      try {
        return await batch(selected, priority);
      } catch (error) {
        if (!isBatchBodyRefusal(error)) {
          throw error;
        }
      }
    }
    return writeBulkPriorityPerRow(selected, priority, write);
  };
  return {
    isPending,
    mutation,
    executor: async (rows, value) => {
      if (
        value !== null &&
        !(typeof value === "string" && isPriorityValue(value))
      ) {
        throw new TypeError("Priority bulk action requires a priority");
      }
      const response = await mutation(
        rows.map((row) => row.id),
        value
      );
      return { results: response.results, transactionIds: [] };
    },
    undo: (priority) => ({
      restore: bulkPriorityPerRowRestore(targets, priority, write),
    }),
  };
}

async function writeBulkPriorityPerRow(
  targets: readonly BulkPriorityRowTarget[],
  priority: Priority | null,
  write: BulkPriorityRowWrite
): Promise<BatchMutationResponse> {
  const settled = await Promise.all(
    targets.map((target) =>
      write({
        artifactId: target.artifactId,
        priority,
        expectedPriority: target.priority,
      }).then(
        () => ({ id: target.id, failure: undefined }),
        (error: unknown) => ({ id: target.id, failure: { error } })
      )
    )
  );
  const firstFailure = settled.find((row) => row.failure)?.failure;
  if (firstFailure && settled.every((row) => row.failure)) {
    throw firstFailure.error;
  }
  return {
    results: settled.map((row) =>
      row.failure
        ? batchItemFailed(row.id, BatchItemFailureCode.OutcomeUnknown)
        : batchItemApplied(row.id)
    ),
  };
}

function bulkPriorityPerRowRestore(
  targets: readonly BulkPriorityRowTarget[],
  priority: Priority | null,
  write: BulkPriorityRowWrite
): (appliedIds: readonly string[]) => (() => Promise<void>) | undefined {
  return (appliedIds) => {
    const applied = new Set(appliedIds);
    const moved = targets.filter(
      (target) => applied.has(target.id) && target.priority !== priority
    );
    if (moved.length === 0) {
      return undefined;
    }
    return async () => {
      const settled = await Promise.allSettled(
        moved.map((target) =>
          write({
            artifactId: target.artifactId,
            priority: target.priority,
            expectedPriority: priority,
          })
        )
      );
      const failed = settled.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      if (failed) {
        throw failed.reason;
      }
    };
  };
}

function isBatchBodyRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === Status.BadRequest &&
    UNRECOGNIZED_KIND_KEY_BODY.safeParse(error.data).success
  );
}

const UNRECOGNIZED_KIND_KEY_BODY = z
  .object({
    success: z.literal(false),
    error: z.literal('Unrecognized key: "kind"'),
  })
  .strict();

type BulkPriorityBatchWrite = (
  targets: readonly BulkPriorityRowTarget[],
  priority: Priority | null
) => Promise<BatchMutationResponse>;
