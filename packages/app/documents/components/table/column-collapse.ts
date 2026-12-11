import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { DEFAULT_PRIORITY } from "@repo/app/shared/lib/priority-constants";

const EMPTY = Symbol("empty");
type ColumnKey = string | typeof EMPTY;

export type ColumnCollapseContext = {
  hasParent: (id: string) => boolean;
  collapseConstantColumns?: boolean;
};

type ColumnExtractor = (
  item: DocumentRowItem,
  context: ColumnCollapseContext
) => ColumnKey;

function assigneeKey(item: DocumentRowItem): ColumnKey {
  if (item.kind === "project" || getRowTypeConfig(item)?.editable === false) {
    return EMPTY;
  }
  return item.data.assignee?.id ?? EMPTY;
}

function projectKey(item: DocumentRowItem): ColumnKey {
  if (item.kind === "project") {
    return item.data.id;
  }
  if (item.kind === "document" && item.data.project) {
    return item.data.project.id;
  }
  return EMPTY;
}

function priorityKey(item: DocumentRowItem): ColumnKey {
  if (item.kind === "project" || getRowTypeConfig(item)?.editable === false) {
    return EMPTY;
  }
  const priority = item.data.priority ?? null;
  return priority && priority !== DEFAULT_PRIORITY ? priority : EMPTY;
}

function parentKey(
  item: DocumentRowItem,
  context: ColumnCollapseContext
): ColumnKey {
  return context.hasParent(item.data.id) ? item.data.id : EMPTY;
}

const EMPTY_COLLAPSE_EXTRACTORS: Partial<
  Record<DocumentColumn, ColumnExtractor>
> = {
  [DocumentColumn.Parent]: parentKey,
  [DocumentColumn.Priority]: priorityKey,
};

const CONSTANT_COLLAPSE_EXTRACTORS: Partial<
  Record<DocumentColumn, ColumnExtractor>
> = {
  [DocumentColumn.Assignee]: assigneeKey,
  [DocumentColumn.Project]: projectKey,
};

function isEmptyForAllRows(
  extractor: ColumnExtractor,
  items: DocumentRowItem[],
  context: ColumnCollapseContext
): boolean {
  return items.every((item) => extractor(item, context) === EMPTY);
}

function isConstantAcrossRows(
  extractor: ColumnExtractor,
  items: DocumentRowItem[],
  context: ColumnCollapseContext
): boolean {
  const first = extractor(items[0], context);
  return items.every((item) => extractor(item, context) === first);
}

function shouldCollapse(
  column: DocumentColumn,
  items: DocumentRowItem[],
  context: ColumnCollapseContext
): boolean {
  const emptyExtractor = EMPTY_COLLAPSE_EXTRACTORS[column];
  if (emptyExtractor && isEmptyForAllRows(emptyExtractor, items, context)) {
    return true;
  }
  const constantExtractor = CONSTANT_COLLAPSE_EXTRACTORS[column];
  if (
    context.collapseConstantColumns &&
    items.length >= 2 &&
    constantExtractor &&
    (isEmptyForAllRows(constantExtractor, items, context) ||
      isConstantAcrossRows(constantExtractor, items, context))
  ) {
    return true;
  }
  return false;
}

export function collapseUninformativeColumns(
  columns: DocumentColumn[],
  items: DocumentRowItem[],
  context: ColumnCollapseContext
): DocumentColumn[] {
  if (items.length === 0) {
    return columns;
  }
  return columns.filter((column) => !shouldCollapse(column, items, context));
}
