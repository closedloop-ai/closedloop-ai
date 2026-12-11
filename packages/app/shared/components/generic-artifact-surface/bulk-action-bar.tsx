"use client";

import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import {
  TableBulkActionBar,
  TableBulkActionButton,
  TableSelectionAnnouncer,
} from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  type TableBulkActionDescriptor,
  TableBulkActionLifecycle,
  TableBulkActions,
  type TableBulkSelectionControls,
  useTableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import { type CountNoun, pluralize } from "@repo/design-system/lib/count-noun";
import { XIcon } from "lucide-react";
import { useRef } from "react";

export function ArtifactBulkActionBar({
  actions,
  getSelectionGeneration,
  minimumSelectedRows = 0,
  noun = ARTIFACT_NOUN,
  onClear,
  onRetainSelection,
  rowIds,
}: {
  actions: readonly TableBulkActionDescriptor[];
  getSelectionGeneration?: () => number;
  minimumSelectedRows?: number;
  noun?: CountNoun;
  onClear: () => void;
  onRetainSelection: (rowIds: readonly string[]) => void;
  rowIds: readonly string[];
}) {
  const selection: TableBulkSelectionControls = useTableBulkSelectionControls(
    rowIds,
    {
      clear: onClear,
      retain: onRetainSelection,
      ...(getSelectionGeneration
        ? { getGeneration: getSelectionGeneration }
        : {}),
    }
  );
  const latest = useRef({ actions, rowIds, selection });
  latest.current = { actions, rowIds, selection };
  const previousActions = useRef<readonly TableBulkActionDescriptor[]>([]);
  const previousSelection = useRef<string | undefined>(undefined);
  const selectionKey = JSON.stringify([
    getSelectionGeneration?.(),
    [...rowIds].sort(),
    actions.map((action) => action.id),
  ]);

  useIsomorphicLayoutEffect(() => {
    const next = latest.current;
    const activeIds = new Set(next.actions.map((action) => action.id));
    for (const action of previousActions.current) {
      if (!activeIds.has(action.id)) {
        action.onLifecycle?.({
          kind: TableBulkActionLifecycle.Dispose,
          rowIds: next.rowIds,
          selection: next.selection,
        });
      }
    }
    if (previousSelection.current !== selectionKey) {
      for (const action of next.actions) {
        action.onLifecycle?.({
          kind: TableBulkActionLifecycle.Selection,
          rowIds: next.rowIds,
          selection: next.selection,
        });
      }
    }
    previousActions.current = next.actions;
    previousSelection.current = selectionKey;
  }, [selectionKey]);

  useIsomorphicLayoutEffect(
    () => () => {
      const current = latest.current;
      for (const action of current.actions) {
        action.onLifecycle?.({
          kind: TableBulkActionLifecycle.Dispose,
          rowIds: current.rowIds,
          selection: current.selection,
        });
      }
    },
    []
  );

  if (
    rowIds.length < minimumSelectedRows &&
    !actions.some((action) => action.canRetrySelection?.(rowIds, selection))
  ) {
    return null;
  }
  return (
    <TableBulkActionBar
      actionLabel={selectionSentence(rowIds.length, noun)}
      actions={
        <>
          <TableBulkActions
            actions={actions}
            rowIds={rowIds}
            selection={selection}
          />
          <TableBulkActionButton label="Clear selection" onClick={onClear}>
            <XIcon />
          </TableBulkActionButton>
        </>
      }
    />
  );
}

export function ArtifactSelectionAnnouncer({ count }: { count: number }) {
  return <TableSelectionAnnouncer count={count} noun={ARTIFACT_NOUN} />;
}

export function selectionSentence(
  count: number,
  noun: CountNoun = ARTIFACT_NOUN
): string {
  return `${count} ${pluralize(noun, count)} selected`;
}
