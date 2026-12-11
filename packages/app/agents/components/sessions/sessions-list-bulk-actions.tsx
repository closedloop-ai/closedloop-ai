"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import type { GridRowSelectionController } from "@repo/design-system/hooks/use-grid-row-selection";
import { useListBulkSelection } from "../../../shared/components/generic-artifact-surface/use-list-bulk-selection";
import { SESSIONS_NOUN } from "../../lib/sessions-noun";
import { sessionsFavoriteBulkActions } from "./sessions-bulk-favorite-action";
import type { SessionsFavoriteController } from "./sessions-list-interactions";

export function sessionsListBulkActions({
  actions,
  favorites,
  selectedRows,
}: {
  actions?:
    | readonly TableBulkActionDescriptor[]
    | ((
        selectedRows: readonly SessionTableRow[]
      ) => readonly TableBulkActionDescriptor[]);
  favorites?: SessionsFavoriteController;
  selectedRows: readonly SessionTableRow[];
}): readonly TableBulkActionDescriptor[] {
  if (typeof actions === "function") {
    return actions(selectedRows);
  }
  return [
    ...sessionsFavoriteBulkActions({ favorites, rows: selectedRows }),
    ...(actions ?? []),
  ];
}

export function useSessionsListBulkSelection({
  bulkActions,
  controller,
  favorites,
  reconcileVisibleRows,
  rows,
  rowsIncomplete,
  rowsLoading,
}: {
  bulkActions?:
    | readonly TableBulkActionDescriptor[]
    | ((
        selectedRows: readonly SessionTableRow[]
      ) => readonly TableBulkActionDescriptor[]);
  controller?: GridRowSelectionController;
  favorites?: SessionsFavoriteController;
  reconcileVisibleRows: boolean;
  rows: readonly SessionTableRow[];
  rowsIncomplete: boolean;
  rowsLoading: boolean;
}) {
  return useListBulkSelection({
    actions: (selectedRows) =>
      sessionsListBulkActions({
        actions: bulkActions,
        favorites,
        selectedRows,
      }),
    controller,
    enabled:
      Boolean(favorites) ||
      typeof bulkActions === "function" ||
      (bulkActions?.length ?? 0) > 0,
    noun: SESSIONS_NOUN,
    reconcileVisibleRows,
    rows,
    rowsIncomplete,
    rowsLoading,
  });
}
