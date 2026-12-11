import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type OrderedSection,
  packSectionsIntoPages,
  type SectionPagePlan,
  type SectionPlanPage,
} from "@repo/api/src/types/artifact-section-paging";
import type {
  ProjectTreeResponse,
  TreeNode,
} from "@repo/api/src/types/project-tree";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  type DisplayGroup,
  toRowItem,
} from "@repo/app/documents/components/table/document-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import type { SortKey } from "@repo/app/documents/components/table/sort-keys";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import {
  GroupByMode,
  type GroupByModeOptions,
  type GroupByNonNone,
  groupByMode,
} from "@repo/app/documents/lib/group-by";
import {
  buildFlatItems,
  buildSortedGroups,
  DEFAULT_TABLE_VIEW_ORDERING,
  filterByCategory,
  type TableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";

export type TableViewPage = {
  pagedDocuments: DocumentRowData[];
  pagedTreeData: ProjectTreeResponse | null | undefined;
  total: number;
};

type CountInput = {
  documents: DocumentRowData[];
  treeData: ProjectTreeResponse | null | undefined;
  filterCategory: FilterCategory;
  applyProjectFilters?: (items: DocumentRowItem[]) => DocumentRowItem[];
  sortBy: SortKey | null;
  sortDir: "asc" | "desc";
  groupBy: GroupByMode;
  ordering?: TableViewOrdering;
};

type PageInput = CountInput & {
  page: number;
  pageSize: number;
  pageIds?: readonly string[];
};

export function countTableViewRows(input: CountInput): number {
  if (input.filterCategory === "branches") {
    return buildBranchFlatItems(input).length;
  }
  if (input.filterCategory !== "all") {
    return buildCategoryFlatItems(input).length;
  }
  return buildAllRootIds(input).length;
}

export function pageTableView(input: PageInput): TableViewPage {
  if (input.filterCategory === "branches") {
    return pageBranchesTab(input);
  }
  if (input.filterCategory !== "all") {
    return pageCategoryTab(input);
  }
  return pageAllTab(input);
}

function buildAllRootGroups(input: CountInput): DisplayGroup[] {
  const { groups } = buildSortedGroups({
    treeData: input.treeData ?? null,
    documents: input.documents,
    applyProjectFilters: input.applyProjectFilters,
    sortBy: input.sortBy,
    sortDir: input.sortDir,
    ordering: orderingOf(input),
  });
  return groups;
}

function buildAllRootIds(input: CountInput): string[] {
  return orderGroupsForPaging(
    buildAllRootGroups(input),
    input.groupBy,
    orderingOf(input).groupOptions
  ).map((group) => group.groupKey);
}

function pageAllTab(input: PageInput): TableViewPage {
  const rootIds = buildAllRootIds(input);
  const total = rootIds.length;
  const pageIds = new Set(
    input.pageIds ?? sliceForPage(rootIds, input.page, input.pageSize)
  );

  const pagedTreeData = sliceTreeDataByRoots(input.treeData, pageIds);
  const rootDocs = input.documents.filter((doc) => pageIds.has(doc.id));
  const nestedDocIds = collectNestedDocumentIds(pagedTreeData);
  const nestedDocs = input.documents.filter((doc) => nestedDocIds.has(doc.id));
  return {
    pagedDocuments: dedupeById([...rootDocs, ...nestedDocs]),
    pagedTreeData,
    total,
  };
}

function buildCategoryFlatItems(input: CountInput): DocumentRowItem[] {
  const filtered = filterByCategory(input.documents, input.filterCategory);
  const items = buildFlatItems(
    filtered.map(toRowItem),
    input.applyProjectFilters,
    input.sortBy,
    input.sortDir,
    orderingOf(input)
  );
  return orderFlatItemsForPaging(
    items,
    input.groupBy,
    orderingOf(input).groupOptions
  );
}

function pageCategoryTab(input: PageInput): TableViewPage {
  const items = buildCategoryFlatItems(input);
  const total = items.length;
  const pageIds = new Set(
    input.pageIds ??
      sliceForPage(items, input.page, input.pageSize).map((i) => i.data.id)
  );
  return {
    pagedDocuments: input.documents.filter((doc) => pageIds.has(doc.id)),
    pagedTreeData: input.treeData,
    total,
  };
}

function buildBranchFlatItems(input: CountInput): DocumentRowItem[] {
  const items = collectBranchRowItems(input.treeData);
  const flat = buildFlatItems(
    items,
    input.applyProjectFilters,
    input.sortBy,
    input.sortDir,
    orderingOf(input)
  );
  return orderFlatItemsForPaging(
    flat,
    input.groupBy,
    orderingOf(input).groupOptions
  );
}

function pageBranchesTab(input: PageInput): TableViewPage {
  const items = buildBranchFlatItems(input);
  const total = items.length;
  const pageIds = new Set(
    input.pageIds ??
      sliceForPage(items, input.page, input.pageSize).map((i) => i.data.id)
  );
  return {
    pagedDocuments: [],
    pagedTreeData: sliceTreeDataToPagedBranches(input.treeData, pageIds),
    total,
  };
}

function collectNestedDocumentIds(
  treeData: ProjectTreeResponse | null | undefined
): Set<string> {
  const ids = new Set<string>();
  for (const node of treeData?.nodes ?? []) {
    if (node.root.type === ArtifactType.Document) {
      ids.add(node.root.id);
    }
    for (const child of node.children) {
      if (child.type === ArtifactType.Document) {
        ids.add(child.id);
      }
    }
  }
  return ids;
}

function collectBranchRowItems(
  treeData: ProjectTreeResponse | null | undefined
): DocumentRowItem[] {
  const items: DocumentRowItem[] = [];
  const seen = new Set<string>();
  for (const node of treeData?.nodes ?? []) {
    if (node.root.type === ArtifactType.Branch && !seen.has(node.root.id)) {
      seen.add(node.root.id);
      items.push({ kind: "branch", data: node.root });
    }
    for (const child of node.children) {
      if (child.type === ArtifactType.Branch && !seen.has(child.id)) {
        seen.add(child.id);
        items.push({ kind: "branch", data: child });
      }
    }
  }
  return items;
}

function sliceTreeDataByRoots(
  treeData: ProjectTreeResponse | null | undefined,
  rootIds: Set<string>
): ProjectTreeResponse | null | undefined {
  if (treeData === null || treeData === undefined) {
    return treeData;
  }
  const nodes = treeData.nodes.filter((node) => rootIds.has(node.root.id));
  return withKeptParentLinks(treeData, nodes);
}

function sliceForPage<T>(items: T[], page: number, pageSize: number): T[] {
  const start = page * pageSize;
  return items.slice(start, start + pageSize);
}

function dedupeById(docs: DocumentRowData[]): DocumentRowData[] {
  const seen = new Set<string>();
  const out: DocumentRowData[] = [];
  for (const doc of docs) {
    if (seen.has(doc.id)) {
      continue;
    }
    seen.add(doc.id);
    out.push(doc);
  }
  return out;
}

function withKeptParentLinks(
  treeData: ProjectTreeResponse,
  nodes: TreeNode[]
): ProjectTreeResponse {
  const keptRootIds = new Set(nodes.map((node) => node.root.id));
  const flatParents = (treeData.flatParents ?? []).filter((entry) =>
    keptRootIds.has(entry.childId)
  );
  return {
    nodes,
    externalParents: treeData.externalParents.filter((entry) =>
      keptRootIds.has(entry.childId)
    ),
    ...(flatParents.length > 0 && { flatParents }),
    ...(treeData.hierarchy && {
      hierarchy: { ...treeData.hierarchy, diagnosticsComplete: false },
    }),
    ...(treeData.truncation && { truncation: treeData.truncation }),
  };
}

function sliceTreeDataToPagedBranches(
  treeData: ProjectTreeResponse | null | undefined,
  pageIds: Set<string>
): ProjectTreeResponse | null | undefined {
  if (treeData === null || treeData === undefined) {
    return treeData;
  }
  const retainedRootIds = new Set(
    treeData.nodes
      .filter(
        (node) =>
          node.root.type === ArtifactType.Branch && pageIds.has(node.root.id)
      )
      .map((node) => node.root.id)
  );
  const nodes: TreeNode[] = [];
  const promoted = new Set<string>();
  for (const node of treeData.nodes) {
    const children = node.children.filter(
      (child) => child.type !== ArtifactType.Branch || pageIds.has(child.id)
    );
    if (retainedRootIds.has(node.root.id)) {
      nodes.push({ ...node, children });
      continue;
    }
    if (node.root.type !== ArtifactType.Branch) {
      if (children.some((child) => child.type === ArtifactType.Branch)) {
        nodes.push({ ...node, children });
      }
      continue;
    }
    for (const child of children) {
      if (
        child.type === ArtifactType.Branch &&
        !(retainedRootIds.has(child.id) || promoted.has(child.id))
      ) {
        promoted.add(child.id);
        nodes.push({ root: child, children: [] });
      }
    }
  }
  return withKeptParentLinks(treeData, nodes);
}

function orderGroupsForPaging(
  groups: DisplayGroup[],
  groupBy: GroupByMode,
  groupOptions: GroupByModeOptions
): DisplayGroup[] {
  if (groupBy === GroupByMode.None) {
    return groups;
  }
  const sections = groupByMode(
    groups,
    (group) => group.root,
    groupBy as GroupByNonNone,
    groupOptions
  );
  return sections.flatMap((section) => section.values);
}

function orderFlatItemsForPaging(
  items: DocumentRowItem[],
  groupBy: GroupByMode,
  groupOptions: GroupByModeOptions
): DocumentRowItem[] {
  if (groupBy === GroupByMode.None) {
    return items;
  }
  const sections = groupByMode(
    items,
    (item) => item,
    groupBy as GroupByNonNone,
    groupOptions
  );
  return sections.flatMap((section) => section.values);
}

export type TableViewPlanPage = SectionPlanPage;
export type TableViewPagePlan = SectionPagePlan;

export function buildTableViewPagePlan(
  input: CountInput,
  pageSize: number
): TableViewPagePlan | null {
  if (input.groupBy === GroupByMode.None) {
    return null;
  }
  return packSectionsIntoPages(buildOrderedSections(input), pageSize);
}

function buildOrderedSections(input: CountInput): OrderedSection[] {
  const mode = input.groupBy as GroupByNonNone;
  const groupOptions = orderingOf(input).groupOptions;
  if (input.filterCategory === "branches") {
    return flatItemSections(buildBranchFlatItems(input), mode, groupOptions);
  }
  if (input.filterCategory !== "all") {
    return flatItemSections(buildCategoryFlatItems(input), mode, groupOptions);
  }
  return groupByMode(
    buildAllRootGroups(input),
    (group) => group.root,
    mode,
    groupOptions
  ).map((section) => ({
    key: section.descriptor.key,
    ids: section.values.map((group) => group.groupKey),
  }));
}

function flatItemSections(
  items: DocumentRowItem[],
  mode: GroupByNonNone,
  groupOptions: GroupByModeOptions
): OrderedSection[] {
  return groupByMode(items, (item) => item, mode, groupOptions).map(
    (section) => ({
      key: section.descriptor.key,
      ids: section.values.map((item) => item.data.id),
    })
  );
}

function orderingOf(input: CountInput): TableViewOrdering {
  return input.ordering ?? DEFAULT_TABLE_VIEW_ORDERING;
}
