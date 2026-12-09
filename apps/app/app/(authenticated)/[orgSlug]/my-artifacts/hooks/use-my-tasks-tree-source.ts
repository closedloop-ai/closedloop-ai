"use client";

import {
  type ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import {
  type AssignedTreeFacets,
  useAssignedArtifactTree,
} from "@repo/app/projects/hooks/use-assigned-artifact-tree";
import { useMemo } from "react";
import { pruneBranchSubtrees } from "../lib/prune-branch-subtrees";
import type { ServerPageSection } from "./use-my-tasks-server-page";

type MyTasksTreeSourceParams = {
  assigneeId: string | null;
  isActiveSource: boolean;
  isFacetFlagReady?: boolean;
  paging?: { limit: number; offset: number };
  search?: string;
  facets?: AssignedTreeFacets;
  grouping?: { groupBy: ArtifactGroupByMode; pageIndex: number };
  sort?: AssignedTreeSort;
};

export type MyTasksTreeSource = {
  treeData: ProjectTreeResponse | null;
  treeTotal: number | null;
  treeSections: ServerPageSection[] | null;
  treeTotalPages: number | null;
  treeRowsBefore: number | null;
  treeRowOffset: number | null;
  treePageSize: number | null;
  treeSectionOrdering: ArtifactSectionOrdering | null;
  isTreeLoading: boolean;
  isTreeError: boolean;
  isTreePlaceholder: boolean;
  refetchTree: () => void;
};

export function useMyTasksTreeSource({
  assigneeId,
  facets,
  isActiveSource,
  isFacetFlagReady = true,
  grouping,
  paging,
  search,
  sort,
}: MyTasksTreeSourceParams): MyTasksTreeSource {
  const enabled = isActiveSource && isFacetFlagReady;
  const assignedArtifactTree = useAssignedArtifactTree(
    assigneeId,
    paging ? { enabled, facets, grouping, paging, search, sort } : { enabled }
  );

  const treeData = useMemo(
    () => pruneBranchSubtrees(assignedArtifactTree.data),
    [assignedArtifactTree.data]
  );

  return {
    treeData,
    treeTotal: assignedArtifactTree.data?.page?.total ?? null,
    treeSections:
      assignedArtifactTree.data?.page?.sections?.map((section) => ({
        continued: section.continued,
        ids: section.rootIds,
        total: section.total,
      })) ?? null,
    treeTotalPages: assignedArtifactTree.data?.page?.totalPages ?? null,
    treeRowsBefore: assignedArtifactTree.data?.page?.rowsBefore ?? null,
    treeRowOffset: assignedArtifactTree.data?.page?.offset ?? null,
    treePageSize: assignedArtifactTree.data?.page?.limit ?? null,
    treeSectionOrdering: resolveNamedOrdering(
      assignedArtifactTree.data?.page?.ordering
    ),
    isTreeLoading: assignedArtifactTree.isLoading,
    isTreeError: assignedArtifactTree.isError,
    isTreePlaceholder: assignedArtifactTree.isPlaceholderData,
    refetchTree: assignedArtifactTree.refetch,
  };
}

function resolveNamedOrdering(
  named: string | undefined
): ArtifactSectionOrdering | null {
  return (
    Object.values(ArtifactSectionOrdering).find((value) => value === named) ??
    null
  );
}
