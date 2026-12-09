import type { TableFieldOption } from "@repo/design-system/components/ui/table-toolbar-model";

/**
 * ISS-9676 — what one list column may be ASKED to do, in the vocabulary
 * `packages/api/src/types/custom-field.ts` already uses for a custom field.
 *
 * A list surface owns three menus it does not implement: sort, group, and
 * filter all live in `ListSurfaceToolbar` and in `GridTableV2`'s column header
 * actions. Those components are generic by construction and therefore cannot
 * know which of a surface's columns may be ordered, banded, or narrowed on — so
 * each surface answered it by hand, at each call site, in its own spelling.
 * Sessions declares `sortable` on a column spec and a separate group table;
 * Branches declared nothing at all and simply omitted `sortGrouping`.
 *
 * This is the declaration those components read instead. A surface states the
 * capability ONCE per column and the shared controls derive their option lists
 * from it, so a column that loses `isSortable` disappears from the sort menu and
 * from its own clickable header in the same edit.
 *
 * `isSortable` / `isFilterable` are deliberately the custom-field spelling
 * rather than a fourth one: `CustomField.isSortable` is what an admin sets on a
 * field, `CUSTOM_FIELD_CAPABILITIES` is the type-level ceiling over it, and a
 * built-in column is the same question asked of a column the org did not
 * create.
 */

type ColumnFilterCapability =
  | { isFilterable: false; filterFacetId: null }
  | { isFilterable: true; filterFacetId: string };

type ColumnGroupCapability =
  | { isGroupable: false; groupLabel: null }
  | { isGroupable: true; groupLabel: string };

export type ColumnViewModel = {
  id: string;

  label: string;
  isSortable: boolean;
} & ColumnFilterCapability &
  ColumnGroupCapability;

export function sortableColumnOptions(
  columns: readonly ColumnViewModel[]
): readonly TableFieldOption[] {
  return columns
    .filter((column) => column.isSortable)
    .map((column) => ({ id: column.id, label: column.label }));
}

export function groupableColumnOptions(
  columns: readonly ColumnViewModel[]
): readonly TableFieldOption[] {
  return columns.flatMap((column) =>
    column.isGroupable ? [{ id: column.id, label: column.groupLabel }] : []
  );
}

export function isSortableColumn(
  columns: readonly ColumnViewModel[],
  columnId: string
): boolean {
  return columns.some((column) => column.id === columnId && column.isSortable);
}

export function isFilterableColumn(
  columns: readonly ColumnViewModel[],
  columnId: string
): boolean {
  return columns.some(
    (column) => column.id === columnId && column.isFilterable
  );
}

export function isGroupableColumn(
  columns: readonly ColumnViewModel[],
  columnId: string
): boolean {
  return columns.some((column) => column.id === columnId && column.isGroupable);
}

export function filterableFacetIds(
  columns: readonly ColumnViewModel[]
): ReadonlySet<string> {
  return new Set(
    columns.flatMap((column) =>
      column.isFilterable ? [column.filterFacetId] : []
    )
  );
}

export function admitFilterableGroups<Group extends { id: string }>(
  columns: readonly ColumnViewModel[],
  groups: readonly Group[]
): Group[] {
  const admitted = filterableFacetIds(columns);
  return groups.filter((group) => admitted.has(group.id));
}
