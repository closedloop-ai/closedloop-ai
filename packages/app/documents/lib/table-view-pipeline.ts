import { ArtifactType } from "@repo/api/src/types/artifact";
import { artifactStatusLabelRankOrNull } from "@repo/api/src/types/artifact-status-label-order";
import { DocumentType } from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  type DisplayGroup,
  filterDisplayGroups,
  getItemTitle,
  groupByProjectTree,
  isDocumentArtifact,
  isFeatureDoc,
  toRowItem,
} from "@repo/app/documents/components/table/document-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { isDocumentRowItem } from "@repo/app/documents/components/table/row-type-registry";
import type { SortKey } from "@repo/app/documents/components/table/sort-keys";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { matchesFilter } from "@repo/app/documents/lib/document-filter";
import {
  getArtifactRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import {
  GroupByMode,
  type GroupByModeOptions,
} from "@repo/app/documents/lib/group-by";
import {
  type RowTypeConfigOptionsResolver,
  rowArtifactStatus,
  rowArtifactStatusEvidence,
  STORED_SESSION_STATUS_ROW_OPTIONS,
} from "@repo/app/documents/lib/row-artifact-status";
import {
  addNodeParentEntries,
  type ParentEntry,
} from "@repo/app/projects/lib/project-tree-utils";
import { comparePriorityValuesForSort } from "@repo/app/shared/lib/priority-sort";
import { compareSlugValues } from "@repo/app/shared/lib/sort-comparators";
import type {
  SortConfig,
  SortDirection,
} from "@repo/app/shared/lib/table-utils";
import { sortTableData } from "@repo/app/shared/lib/table-utils";
import { compareAssigneeNames } from "@repo/app/shared/lib/user-utils";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import { compareNullableNumber } from "@repo/lib/sort-comparators";
import type { OrgPathBuilder } from "@repo/navigation/navigation-adapter";
import {
  collectPaintedDocumentGroupRows,
  collectVisibleDocumentRows,
  documentTreeRoots,
} from "./documents-grid-groups";

export function buildParentMap(
  treeData: ProjectTreeResponse | null,
  orgSlug: string | OrgPathBuilder
): Map<string, ParentEntry> {
  const map = new Map<string, ParentEntry>();
  if (!treeData) {
    return map;
  }
  const slug = typeof orgSlug === "string" ? orgSlug : "";
  for (const node of treeData.nodes) {
    addNodeParentEntries(node, map, slug);
  }
  for (const entry of treeData.flatParents ?? []) {
    if (map.has(entry.childId)) {
      continue;
    }
    map.set(entry.childId, {
      title: entry.parent.name,
      href: withOrgSlug(slug, getArtifactRoute(entry.parent)),
    });
  }
  for (const entry of treeData.externalParents) {
    if (map.has(entry.childId) || !isDocumentArtifact(entry.parent)) {
      continue;
    }
    map.set(entry.childId, {
      title: entry.parent.name,
      href: withOrgSlug(slug, getArtifactRoute(entry.parent)),
    });
  }
  if (typeof orgSlug === "function") {
    for (const entry of map.values()) {
      if (entry.href) {
        entry.href = orgSlug(entry.href.slice(1));
      }
    }
  }
  return map;
}

export function filterByCategory(
  documents: DocumentRowData[],
  category: FilterCategory,
  filterText = ""
): DocumentRowData[] {
  const byText = documents.filter((d) => matchesFilter(d, filterText));

  switch (category) {
    case "all":
      return byText;
    case "documents":
      return byText.filter((d) => d.type === DocumentType.Prd);
    case "features":
      return byText.filter(isFeatureDoc);
    case "plans":
      return byText.filter((d) => d.type === DocumentType.ImplementationPlan);
    case "branches":
      return [];
    default: {
      const exhaustive: never = category;
      return exhaustive;
    }
  }
}

function getItemSortType(item: DocumentRowItem): string {
  if (item.kind === "project") {
    return "PROJECT";
  }
  return item.data.type;
}

function compareByPriority(
  a: DocumentRowItem,
  b: DocumentRowItem,
  direction: "asc" | "desc"
): number {
  return comparePriorityValuesForSort(
    a.data.priority,
    b.data.priority,
    direction
  );
}

function compareBySlug(a: DocumentRowItem, b: DocumentRowItem): number {
  return compareSlugValues(a.data.slug, b.data.slug);
}

function compareByUpdatedAt(a: DocumentRowItem, b: DocumentRowItem): number {
  const aDate = new Date(a.data.updatedAt).getTime();
  const bDate = new Date(b.data.updatedAt).getTime();
  return aDate - bDate;
}

export type ItemSortConfigs = Record<string, SortConfig<DocumentRowItem>>;

const ITEM_SORT_CONFIGS: ItemSortConfigs = {
  title: {
    key: "title",
    comparator: (a, b) => getItemTitle(a).localeCompare(getItemTitle(b)),
  },
  type: {
    key: "type",
    comparator: (a, b) => {
      const aType = getItemSortType(a);
      const bType = getItemSortType(b);
      return aType.localeCompare(bType);
    },
  },
  updated: {
    key: "updatedAt",
    comparator: compareByUpdatedAt,
  },
  assignee: {
    key: "assignee",
    comparator: (a, b) =>
      compareAssigneeNames(a.data.assignee, b.data.assignee),
  },
  priority: {
    key: "priority",
    directedComparator: compareByPriority,
  },
  status: statusLabelSortConfig(STORED_SESSION_STATUS_ROW_OPTIONS),
  slug: {
    key: "slug",
    comparator: compareBySlug,
  },
};

export function resolveTreeData(
  providedTreeData: ProjectTreeResponse | null | undefined,
  providedLoading: boolean | undefined,
  fetchedData: ProjectTreeResponse | undefined,
  fetchedLoading: boolean
): {
  treeData: ProjectTreeResponse | null | undefined;
  isLoadingTree: boolean;
} {
  if (providedTreeData === undefined) {
    return { treeData: fetchedData, isLoadingTree: fetchedLoading };
  }
  return {
    treeData: providedTreeData,
    isLoadingTree: providedLoading ?? false,
  };
}

export function buildSortedGroups({
  treeData,
  documents,
  applyProjectFilters,
  filterText = "",
  sortBy,
  sortDir,
  ordering = DEFAULT_TABLE_VIEW_ORDERING,
}: {
  treeData: ProjectTreeResponse | null;
  documents: DocumentRowData[];
  applyProjectFilters?: (items: DocumentRowItem[]) => DocumentRowItem[];
  filterText?: string;
  sortBy: SortKey | null;
  sortDir: "asc" | "desc";
  ordering?: TableViewOrdering;
}): { groups: DisplayGroup[]; contextExpandedIds: Set<string> } {
  const ungrouped: DisplayGroup[] = treeData
    ? groupByProjectTree(treeData.nodes, documents)
    : documents.map((doc) => ({
        groupKey: doc.id,
        root: toRowItem(doc),
        children: [],
      }));

  const text = filterText.trim().toLowerCase();
  const matchesText = (item: DocumentRowItem) => {
    if (text === "") {
      return true;
    }
    if (item.kind === "project") {
      return true;
    }
    if (isDocumentRowItem(item)) {
      return matchesFilter(item.data, filterText);
    }
    return getItemTitle(item).toLowerCase().includes(text);
  };

  const needsFiltering = applyProjectFilters !== undefined || text !== "";
  const { groups: filtered, contextExpandedIds } = needsFiltering
    ? filterDisplayGroups(
        ungrouped,
        (item) =>
          matchesText(item) &&
          (!applyProjectFilters || applyProjectFilters([item]).length > 0)
      )
    : { groups: ungrouped, contextExpandedIds: new Set<string>() };

  const config = sortBy ? ordering.itemSortConfigs[sortBy] : null;
  if (!(config?.comparator || config?.directedComparator)) {
    return { groups: filtered, contextExpandedIds };
  }
  const dirMultiplier = sortDir === "asc" ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    if (config.directedComparator) {
      return config.directedComparator(a.root, b.root, sortDir);
    }
    return config.comparator!(a.root, b.root) * dirMultiplier;
  });
  return { groups: sorted, contextExpandedIds };
}

export function buildFlatItems(
  sourceItems: DocumentRowItem[],
  applyProjectFilters:
    | ((items: DocumentRowItem[]) => DocumentRowItem[])
    | undefined,
  sortBy: SortKey | null,
  sortDir: "asc" | "desc",
  ordering: TableViewOrdering = DEFAULT_TABLE_VIEW_ORDERING
): DocumentRowItem[] {
  const items = applyProjectFilters
    ? applyProjectFilters(sourceItems)
    : sourceItems;
  if (sortBy) {
    const config = ordering.itemSortConfigs[sortBy];
    if (config) {
      return sortTableData(items, sortBy, ordering.itemSortConfigs, sortDir);
    }
  }
  return items;
}

export function treeHasRenderableArtifacts(
  treeData: ProjectTreeResponse | null | undefined
): boolean {
  if (!treeData) {
    return false;
  }
  return treeData.nodes.some(
    (node) =>
      isRenderableNonDocumentType(node.root.type) ||
      node.children.some((child) => isRenderableNonDocumentType(child.type))
  );
}

function isRenderableNonDocumentType(type: ArtifactType): boolean {
  switch (type) {
    case ArtifactType.Branch:
    case ArtifactType.Session:
      return true;
    case ArtifactType.Document:
    case ArtifactType.Deployment:
    case ArtifactType.StorybookStory:
      return false;
    default: {
      const unhandled: never = type;
      return unhandled;
    }
  }
}

export function buildRenderedItems({
  groupBy,
  gridGroups,
  isGroupedView,
  flatItems,
  groups,
  isGroupExpanded,
}: {
  groupBy: GroupByMode;
  gridGroups: readonly GridTableV2Group<DocumentRowItem>[];
  isGroupedView: boolean;
  flatItems: DocumentRowItem[];
  groups: DisplayGroup[];
  isGroupExpanded: (key: string) => boolean;
}): DocumentRowItem[] {
  if (groupBy !== GroupByMode.None) {
    const roots = gridGroups.flatMap((group) => group.items);
    if (isGroupedView) {
      return collectVisibleDocumentRows(roots, isGroupExpanded);
    }
    return roots;
  }
  if (!isGroupedView) {
    return flatItems;
  }
  return collectVisibleDocumentRows(documentTreeRoots(groups), isGroupExpanded);
}

export function buildCollapseVisibleItems({
  groupBy,
  gridGroups,
  isGroupedView,
  flatItems,
  groups,
  isGroupExpanded,
  isSectionExpanded,
}: {
  groupBy: GroupByMode;
  gridGroups: readonly GridTableV2Group<DocumentRowItem>[];
  isGroupedView: boolean;
  flatItems: DocumentRowItem[];
  groups: DisplayGroup[];
  isGroupExpanded: (key: string) => boolean;
  isSectionExpanded: (key: string) => boolean;
}): DocumentRowItem[] {
  if (groupBy !== GroupByMode.None) {
    return collectPaintedDocumentGroupRows({
      gridGroups,
      isGroupExpanded,
      isNested: isGroupedView,
      isSectionExpanded,
    }).map((row) => row.item);
  }
  if (!isGroupedView) {
    return flatItems;
  }
  return collectVisibleDocumentRows(documentTreeRoots(groups), isGroupExpanded);
}

export type TableViewOrdering = {
  itemSortConfigs: ItemSortConfigs;
  groupOptions: GroupByModeOptions;
};

export const DEFAULT_TABLE_VIEW_ORDERING: TableViewOrdering = Object.freeze({
  itemSortConfigs: ITEM_SORT_CONFIGS,
  groupOptions: Object.freeze({}) as GroupByModeOptions,
});

export function rootFirstTableViewOrdering(
  resolveRowOptions: RowTypeConfigOptionsResolver
): TableViewOrdering {
  const cached = ROOT_FIRST_ORDERINGS.get(resolveRowOptions);
  if (cached) {
    return cached;
  }
  const ordering: TableViewOrdering = Object.freeze({
    itemSortConfigs: Object.freeze({
      ...ITEM_SORT_CONFIGS,
      status: statusLabelSortConfig(resolveRowOptions),
    }),
    groupOptions: Object.freeze({
      sectionRoot: (item: DocumentRowItem) =>
        rowArtifactStatus(item, resolveRowOptions(item)).root,
      statusEvidence: (item: DocumentRowItem) =>
        rowArtifactStatusEvidence(item, resolveRowOptions(item)),
    }),
  });
  ROOT_FIRST_ORDERINGS.set(resolveRowOptions, ordering);
  return ordering;
}

export function retainedStatusTableViewOrdering(
  resolveRowOptions: RowTypeConfigOptionsResolver
): TableViewOrdering {
  const cached = RETAINED_STATUS_ORDERINGS.get(resolveRowOptions);
  if (cached) {
    return cached;
  }
  const ordering: TableViewOrdering = Object.freeze({
    itemSortConfigs: Object.freeze({
      ...ITEM_SORT_CONFIGS,
      status: statusLabelSortConfig(resolveRowOptions),
    }),
    groupOptions: Object.freeze({
      statusEvidence: (item: DocumentRowItem) =>
        rowArtifactStatusEvidence(item, resolveRowOptions(item)),
    }),
  });
  RETAINED_STATUS_ORDERINGS.set(resolveRowOptions, ordering);
  return ordering;
}

const ROOT_FIRST_ORDERINGS = new WeakMap<
  RowTypeConfigOptionsResolver,
  TableViewOrdering
>();

const RETAINED_STATUS_ORDERINGS = new WeakMap<
  RowTypeConfigOptionsResolver,
  TableViewOrdering
>();

function statusLabelSortConfig(
  resolveRowOptions: RowTypeConfigOptionsResolver
): SortConfig<DocumentRowItem> {
  const rank = (item: DocumentRowItem) =>
    artifactStatusLabelRankOrNull(
      rowArtifactStatus(item, resolveRowOptions(item))
    );
  return {
    key: "status",
    directedComparator: (a, b, direction: SortDirection) =>
      compareNullableNumber(rank(a), rank(b), direction),
  };
}

export function vocabularyTableViewOrdering(
  resolveRowOptions: RowTypeConfigOptionsResolver
): TableViewOrdering {
  const cached = VOCABULARY_ORDERINGS.get(resolveRowOptions);
  if (cached) {
    return cached;
  }
  const ordering: TableViewOrdering = Object.freeze({
    itemSortConfigs: Object.freeze({
      ...ITEM_SORT_CONFIGS,
      status: statusLabelSortConfig(resolveRowOptions),
    }),
    groupOptions: DEFAULT_TABLE_VIEW_ORDERING.groupOptions,
  });
  VOCABULARY_ORDERINGS.set(resolveRowOptions, ordering);
  return ordering;
}

const VOCABULARY_ORDERINGS = new WeakMap<
  RowTypeConfigOptionsResolver,
  TableViewOrdering
>();
