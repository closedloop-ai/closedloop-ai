
import {
  applyColumnWidths,
  mergeColumnOrder,
  orderColumns,
} from "@closedloop-ai/design-system/lib/column-order";
import {
  clampColumnWidthToBounds,
  type ColumnDefinition,
  type ColumnRegistry,
  resolveColumnCapabilities,
  resolveColumnDefaultWidth,
  toGridColumn,
} from "@closedloop-ai/design-system/lib/column-registry";
import type { GridTableV2Column } from "@closedloop-ai/design-system/lib/grid-table-v2-types";

export type ColumnLayoutViewState = {
  columnOrder?: readonly string[];
  hiddenColumnIds?: readonly string[];
  columnWidths?: Readonly<Record<string, number>>;
};

export type ColumnLayoutTracks = {
  leadingTracks?: readonly string[];
  trailingTracks?: readonly string[];
};

export type ResolvedColumnLayout = {
  columns: GridTableV2Column[];
  gridTemplateColumns: string;
  columnOrder: string[];
  toPersistedColumnOrder: (visibleOrder: readonly string[]) => string[];
  columnWidths: Record<string, number>;
  movableColumnIds: string[];
  resizableColumnIds: string[];
  hiddenColumnIds: string[];
};

export function resolveColumnLayout(
  registry: ColumnRegistry,
  viewState?: ColumnLayoutViewState,
  tracks?: ColumnLayoutTracks
): ResolvedColumnLayout {
  const hiddenColumnIds = resolveHiddenColumnIds(
    registry.definitions,
    viewState?.hiddenColumnIds
  );
  const hidden = new Set(hiddenColumnIds);
  const visible = orderColumns(
    registry.definitions.filter((definition) => !hidden.has(definition.id)),
    viewState?.columnOrder
  );
  const naturalWidths: Record<string, number> = {};
  for (const definition of visible) {
    naturalWidths[definition.id] = resolveColumnDefaultWidth(definition);
  }
  const columnWidths = applyColumnWidths(
    naturalWidths,
    viewState?.columnWidths
  );
  const movableColumnIds: string[] = [];
  const resizableColumnIds: string[] = [];
  for (const definition of visible) {
    columnWidths[definition.id] = clampColumnWidthToBounds(
      definition,
      columnWidths[definition.id]
    );
    const capabilities = resolveColumnCapabilities(definition);
    if (capabilities.movable) {
      movableColumnIds.push(definition.id);
    }
    if (capabilities.resizable) {
      resizableColumnIds.push(definition.id);
    }
  }
  const completeOrder = orderColumns(
    registry.definitions,
    viewState?.columnOrder
  ).map((definition) => definition.id);
  return {
    columns: visible.map(toGridColumn),
    gridTemplateColumns: [
      ...(tracks?.leadingTracks ?? []),
      ...visible.map((definition) => `${columnWidths[definition.id]}px`),
      ...(tracks?.trailingTracks ?? []),
    ].join(" "),
    columnOrder: visible.map((definition) => definition.id),
    toPersistedColumnOrder: (visibleOrder) =>
      mergeColumnOrder(completeOrder, visibleOrder),
    columnWidths,
    movableColumnIds,
    resizableColumnIds,
    hiddenColumnIds,
  };
}

function resolveHiddenColumnIds(
  definitions: readonly ColumnDefinition[],
  requested: readonly string[] | undefined
): string[] {
  const requestedIds = requested === undefined ? undefined : new Set(requested);
  const hidden: string[] = [];
  for (const definition of definitions) {
    if (!resolveColumnCapabilities(definition).hideable) {
      continue;
    }
    const isHidden =
      requestedIds === undefined
        ? definition.defaultHidden === true
        : requestedIds.has(definition.id);
    if (isHidden) {
      hidden.push(definition.id);
    }
  }
  return hidden;
}
