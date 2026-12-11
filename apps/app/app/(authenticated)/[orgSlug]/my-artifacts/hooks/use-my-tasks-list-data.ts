"use client";

import type { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import {
  SORT_KEYS,
  SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import type { TableFilters } from "@repo/app/documents/hooks/use-table-filters";
import type { UseTableViewPaginationResult } from "@repo/app/documents/hooks/use-table-view-pagination";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { DOCUMENTS_INDEX_SEARCH_DEBOUNCE_MS } from "@repo/app/documents/lib/documents-index-paged-read";
import { filterCategorySubtypes } from "@repo/app/documents/lib/filter-category-subtypes";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import type { AssignedTreeFacets } from "@repo/app/projects/hooks/use-assigned-artifact-tree";
import { useDebouncedValue } from "@repo/app/shared/hooks/use-debounced-value";
import { useSortParams } from "@repo/app/shared/hooks/use-sort-params";
import { WEB_SHELL_ROUTE_HREFS } from "@repo/app/shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import { useMemo, useRef, useState } from "react";
import { assignedTreeFacetParams } from "../lib/assigned-tree-facet-params";
import {
  type DocumentListFacetParams,
  toDocumentListFacets,
} from "../lib/flat-tab-facet-params";
import { MY_TASKS_PAGE_SIZE } from "../lib/my-tasks-page-size";
import { toServerSort } from "../lib/my-tasks-server-sort";
import { treeDocumentRows } from "../lib/tree-document-rows";
import { useMyTasksFlatSource } from "./use-my-tasks-flat-source";
import { useMyTasksServerPage } from "./use-my-tasks-server-page";
import { useMyTasksTreeSource } from "./use-my-tasks-tree-source";

type MyTasksListDataInput = {
  assigneeId: string | null;
  isListView: boolean;
  filterCategory: FilterCategory;
  filterText: string;
  groupBy: GroupByMode;
  projects: readonly DocumentRowData["project"][];
  sortPersistenceKey: string | null;
  filters: TableFilters;
  isRecencyWindowActive: boolean;
  isRecencyWindowFlagReady: boolean;
  recency: Pick<
    FindDocumentsOptions,
    "recencyDays" | "includeArchivedProjects"
  >;
};

export type MyTasksListData = {
  documents: DocumentRowData[];
  treeData: ProjectTreeResponse | null;
  isRowSourceLoading: boolean;
  isRowSourcePlaceholder: boolean;
  isRowSourceError: boolean;
  refetchRowSource: () => void;
  pagination: UseTableViewPaginationResult;
  sectionOrdering: ArtifactSectionOrdering | null;
};

export function useMyTasksListData(
  input: MyTasksListDataInput
): MyTasksListData {
  const { filterCategory, filterText, groupBy, isListView } = input;
  const subtypes = filterCategorySubtypes(filterCategory);
  const isTreeTab = isListView && filterCategory === "all";
  const isFlatTab = isListView && subtypes !== null;
  const [serverPage, setServerPage] = useState(0);

  const { sortBy, sortDir } = useSortParams<SortKey>({
    defaultColumn: SortKey.StackRank,
    defaultDirection: "asc",
    mirrorUrl: true,
    rememberedKey: input.sortPersistenceKey,
    route: WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.MyTasks],
    validColumns: SORT_KEYS,
  });
  const sort = toServerSort(sortBy, sortDir);

  const serverSearch = useDebouncedValue(
    filterText,
    DOCUMENTS_INDEX_SEARCH_DEBOUNCE_MS
  );

  const facetSelectionKey = JSON.stringify({
    date: input.filters.date,
    favoritesOnly: input.filters.favoritesOnly,
    hideCompletedItems: input.filters.hideCompletedItems,
    priorities: input.filters.priorities,
    recencyWindow: input.isRecencyWindowActive,
    statuses: input.filters.statuses,
    tagIds: input.filters.tagIds,
  });
  const resolvedFacets = useRef<{
    key: string;
    tree: AssignedTreeFacets;
    flat: DocumentListFacetParams;
  } | null>(null);
  if (resolvedFacets.current?.key !== facetSelectionKey) {
    const now = new Date();
    resolvedFacets.current = {
      flat: toDocumentListFacets(
        assignedTreeFacetParams(input.filters, false, now)
      ),
      key: facetSelectionKey,
      tree: assignedTreeFacetParams(
        input.filters,
        input.isRecencyWindowActive,
        now
      ),
    };
  }
  const facets = resolvedFacets.current;

  const narrowing = [
    filterCategory,
    serverSearch,
    JSON.stringify(facets.tree),
    JSON.stringify(sort ?? null),
  ].join("\u0000");
  const previousNarrowing = useRef(narrowing);
  if (previousNarrowing.current !== narrowing) {
    previousNarrowing.current = narrowing;
    if (serverPage !== 0) {
      setServerPage(0);
    }
  }

  const grouping = useMemo(
    () =>
      groupBy === GroupByMode.None
        ? undefined
        : { groupBy, pageIndex: serverPage },
    [groupBy, serverPage]
  );
  const paging = useMemo(
    () => ({
      limit: MY_TASKS_PAGE_SIZE,
      offset: serverPage * MY_TASKS_PAGE_SIZE,
    }),
    [serverPage]
  );

  const tree = useMyTasksTreeSource({
    assigneeId: input.assigneeId,
    isFacetFlagReady: input.isRecencyWindowFlagReady,
    isActiveSource: isTreeTab,
    ...(isTreeTab
      ? {
          facets: facets.tree,
          ...(grouping ? { grouping } : {}),
          paging,
          search: serverSearch,
          sort,
        }
      : {}),
  });
  const flat = useMyTasksFlatSource({
    assigneeId: input.assigneeId,
    facets: facets.flat,
    ...(grouping ? { grouping } : {}),
    isFacetFlagReady: input.isRecencyWindowFlagReady,
    isActiveSource: isFlatTab,
    paging,
    recency: input.recency,
    search: serverSearch,
    ...(sort ? { sort } : {}),
    subtypes,
  });

  const projectsById = useMemo(
    () =>
      new Map(
        input.projects.flatMap((project) =>
          project ? [[project.id, project] as const] : []
        )
      ),
    [input.projects]
  );
  const treeRows = useMemo(
    () => treeDocumentRows(tree.treeData, projectsById),
    [tree.treeData, projectsById]
  );
  const flatRows = flat.rows;

  const source = resolveRowSource();

  function resolveRowSource() {
    if (!isListView) {
      return {
        documents: NO_ROWS,
        isError: false,
        isLoading: false,
        isPlaceholder: false,
        ordering: null,
        pageSize: null,
        refetch: noop,
        rowOffset: null,
        rowsBefore: null,
        sections: null,
        total: null,
        totalPages: null,
        treeData: null,
        unitsOnPage: 0,
      };
    }
    return isTreeTab
      ? {
          documents: treeRows,
          isError: tree.isTreeError,
          isLoading: tree.isTreeLoading,
          isPlaceholder: tree.isTreePlaceholder,
          ordering: tree.treeSectionOrdering,
          pageSize: tree.treePageSize,
          refetch: tree.refetchTree,
          rowOffset: tree.treeRowOffset,
          rowsBefore: tree.treeRowsBefore,
          sections: tree.treeSections,
          total: tree.treeTotal,
          totalPages: tree.treeTotalPages,
          treeData: tree.treeData,
          unitsOnPage: tree.treeData?.nodes.length ?? 0,
        }
      : {
          documents: flatRows,
          isError: flat.isError,
          isLoading: flat.isLoading,
          isPlaceholder: false,
          ordering: flat.ordering,
          pageSize: flat.pageSize,
          refetch: flat.refetch,
          rowOffset: flat.rowOffset,
          rowsBefore: flat.rowsBefore,
          sections: flat.sections,
          total: flat.total,
          totalPages: flat.totalPages,
          treeData: null,
          unitsOnPage: flatRows.length,
        };
  }

  const pagination = useMyTasksServerPage({
    documents: source.documents,
    groupBy,
    ordering: source.ordering,
    page: serverPage,
    pageSize: source.pageSize,
    rowOffset: source.rowOffset,
    rowsBefore: source.rowsBefore,
    sections: source.sections,
    setPage: setServerPage,
    total: source.total,
    totalPages: source.totalPages,
    treeData: source.treeData,
    unitsOnPage: source.unitsOnPage,
  });

  return {
    documents: source.documents,
    isRowSourceError: source.isError,
    isRowSourceLoading: source.isLoading,
    isRowSourcePlaceholder: source.isPlaceholder,
    pagination,
    refetchRowSource: source.refetch,
    sectionOrdering: source.ordering,
    treeData: source.treeData,
  };
}

const NO_ROWS: DocumentRowData[] = [];

function noop(): void {}
