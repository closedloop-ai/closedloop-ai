import {
  type ArtifactListColumn,
  type ArtifactListColumnExtension,
  type GenericArtifactListShellProps,
  genericArtifactColumns,
  RELATED_SESSIONS_COLUMN_ID,
} from "./artifact-list-model";

type ConfiguredColumnsInput = Pick<
  GenericArtifactListShellProps,
  "columnCapabilities" | "columnTooltips"
> & {
  additionalColumns: readonly ArtifactListColumnExtension[];
  relatedSessionsColumn: ArtifactListColumnExtension;
  unlistedColumnIds: readonly string[];
};

export function buildConfiguredColumns({
  additionalColumns,
  columnCapabilities,
  columnTooltips,
  relatedSessionsColumn,
  unlistedColumnIds,
}: ConfiguredColumnsInput): ArtifactListColumn[] {
  const listed = [
    ...genericArtifactColumns.flatMap((column) => {
      if (
        column.id === "comments" &&
        !unlistedColumnIds.includes(RELATED_SESSIONS_COLUMN_ID)
      ) {
        return [relatedSessionsColumn, column];
      }
      return [column];
    }),
    ...additionalColumns,
  ].filter((column) => !unlistedColumnIds.includes(column.id));
  return placeAnchoredColumns(listed).map((column) => ({
    ...column,
    ...columnCapabilities?.[column.id],
    tooltip:
      columnTooltips?.[column.id] === null
        ? undefined
        : (columnTooltips?.[column.id] ?? column.tooltip),
  }));
}

export function placeAnchoredColumns<
  Column extends { id: string; insertBefore?: string },
>(columns: readonly Column[]): Column[] {
  const byId = new Map(columns.map((column) => [column.id, column]));
  const anchorOf = (column: Column) =>
    column.insertBefore === undefined
      ? undefined
      : byId.get(column.insertBefore);
  const anchorById = new Map<string, Column>();
  for (const column of columns) {
    const anchor = anchorOf(column);
    if (anchor && !anchorChainReturnsTo(column, anchor, anchorOf)) {
      anchorById.set(column.id, anchor);
    }
  }
  const ordered = columns.filter((column) => !anchorById.has(column.id));
  const placedIds = new Set<string>();
  const place = (column: Column, anchor: Column) => {
    if (placedIds.has(column.id)) {
      return;
    }
    const anchorsAnchor = anchorById.get(anchor.id);
    if (anchorsAnchor) {
      place(anchor, anchorsAnchor);
    }
    ordered.splice(ordered.indexOf(anchor), 0, column);
    placedIds.add(column.id);
  };
  for (const column of columns) {
    const anchor = anchorById.get(column.id);
    if (anchor) {
      place(column, anchor);
    }
  }
  return ordered;
}

function anchorChainReturnsTo<Column extends { id: string }>(
  column: Column,
  anchor: Column,
  anchorOf: (column: Column) => Column | undefined
): boolean {
  const seen = new Set<string>();
  for (
    let current: Column | undefined = anchor;
    current && !seen.has(current.id);
    current = anchorOf(current)
  ) {
    if (current.id === column.id) {
      return true;
    }
    seen.add(current.id);
  }
  return false;
}
