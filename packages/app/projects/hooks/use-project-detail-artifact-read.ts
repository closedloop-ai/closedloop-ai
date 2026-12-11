"use client";

import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { useCallback, useState } from "react";
import { useFeatureFlagGateOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import type {
  ProjectArtifactListProps,
  ProjectArtifactReadScope,
} from "../components/project-artifact-list-props";
import { toProjectTreeCategory } from "../lib/project-artifacts-pagination";
import {
  useProjectTreeRootPages,
  useProjectTreeWithDetails,
} from "./use-project-tree";

/** The same gated Project Detail read for Web and Desktop. */
export function useProjectDetailArtifactRead(
  projectId: string,
  activeTab: keyof typeof PROJECT_TREE_FILTER_CATEGORY,
  tabReady: boolean
): Pick<
  ProjectArtifactListProps,
  | "failed"
  | "hasMoreRootPages"
  | "isLoadingMoreRootPages"
  | "loading"
  | "loadMoreRootPages"
  | "loadMoreRootPagesFailed"
  | "onRefresh"
  | "onRetry"
  | "rootContinuation"
  | "tree"
> {
  const treeCategory = toProjectTreeCategory(
    PROJECT_TREE_FILTER_CATEGORY[activeTab]
  );
  const { enabled: continuousScroll, isReady: flagReady } =
    useFeatureFlagGateOptional(CONTINUOUS_SCROLL_LISTS_FLAG_KEY);
  const [viewScope, setViewScope] = useState<
    (ProjectArtifactReadScope & { revision: number }) | null
  >(null);
  const onScopeChange = useCallback((scope: ProjectArtifactReadScope) => {
    setViewScope((previous) =>
      previous?.key === scope.key &&
      previous.layout === scope.layout &&
      previous.tab === scope.tab
        ? previous
        : { ...scope, revision: (previous?.revision ?? 0) + 1 }
    );
  }, []);
  const currentScope = viewScope?.tab === activeTab ? viewScope : null;
  const useContinuousRead = continuousScroll && currentScope?.layout === "list";
  const useHierarchyTree = treeCategory === null || useContinuousRead;
  // Do not start a list read against the preferences from the previous tab.
  const treeReady =
    flagReady && tabReady && (!continuousScroll || currentScope !== null);
  const scrollScope = currentScope
    ? JSON.stringify([activeTab, currentScope.key, currentScope.revision])
    : undefined;
  const tree = useProjectTreeWithDetails(projectId, {
    enabled: treeReady && !useHierarchyTree,
    filters: { includeHierarchyRevision: true },
  });
  const hierarchyTree = useProjectTreeRootPages(projectId, {
    enabled: treeReady && useHierarchyTree,
    ...(useContinuousRead && {
      filters: {
        category: treeCategory ?? undefined,
        limit: DEFAULT_TABLE_PAGE_SIZE,
        ...(currentScope.rootOrder && { rootOrder: currentScope.rootOrder }),
      },
      scrollScope,
    }),
  });
  const rootContinuation = continuousScroll
    ? {
        scope: scrollScope ?? "",
        onScopeChange,
        hasData: hierarchyTree.data !== undefined,
        hasMore: hierarchyTree.hasNextPage === true,
        isError: hierarchyTree.isError,
        isFetching: hierarchyTree.isFetching,
        isFetchingNextPage: hierarchyTree.isFetchingNextPage,
        isLoading: hierarchyTree.isLoading,
        loadedVersion: hierarchyTree.loadedVersion,
        loadMore: hierarchyTree.loadMore,
        refetch: hierarchyTree.refetch,
      }
    : undefined;
  const artifactTreeData = useHierarchyTree ? hierarchyTree.data : tree.data;
  // `isLoadingError`, not `isError`: a failed background refetch keeps the loaded
  // rows on screen (ISS-13741).
  const artifactTreeFailed = selectProjectTreeValue(
    useHierarchyTree,
    hierarchyTree.isLoadingError,
    tree.isLoadingError
  );
  const artifactTreeLoading =
    !treeReady ||
    selectProjectTreeValue(
      useHierarchyTree,
      hierarchyTree.isLoading,
      tree.isLoading
    );
  const refreshArtifactTree = async () =>
    useHierarchyTree
      ? hierarchyTree.refetchMerged()
      : (await tree.refetch()).data;
  const retryArtifactTree = () => {
    if (useHierarchyTree) {
      hierarchyTree.refetch();
    } else {
      tree.refetch();
    }
  };
  return {
    failed: artifactTreeFailed,
    hasMoreRootPages: useHierarchyTree && hierarchyTree.hasNextPage === true,
    isLoadingMoreRootPages:
      useHierarchyTree && hierarchyTree.isFetchingNextPage,
    loading: artifactTreeLoading,
    loadMoreRootPages: hierarchyTree.loadMore,
    loadMoreRootPagesFailed:
      useHierarchyTree && hierarchyTree.isFetchNextPageError,
    onRefresh: refreshArtifactTree,
    onRetry: retryArtifactTree,
    rootContinuation,
    tree: artifactTreeData,
  };
}

function selectProjectTreeValue<T>(
  useHierarchyTree: boolean,
  hierarchyValue: T,
  flatValue: T
): T {
  return useHierarchyTree ? hierarchyValue : flatValue;
}

const PROJECT_TREE_FILTER_CATEGORY = {
  all: "all",
  overview: "all",
  documents: "documents",
  issues: "features",
  plans: "plans",
  branches: "branches",
} as const;
