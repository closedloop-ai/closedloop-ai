"use client";

import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import { projectTreeKeys } from "../../projects/hooks/project-tree-keys";
import {
  type ArtifactPriorityMutation,
  useArtifactPriorityMutation,
} from "../../shared/hooks/use-artifact-priority-mutation";
import type { MutationToastOptions } from "../../shared/query/query-client";
import {
  useBranchesDataSource,
  useBranchesQueryContext,
} from "../data-source/provider";
import { branchesKeys } from "./use-branches";

export function useUpdateBranchPriority(
  surface: ArtifactPriorityEditSurface | undefined,
  toast?: MutationToastOptions
): ArtifactPriorityMutation {
  const dataSource = useBranchesDataSource();
  const { queryClient } = useBranchesQueryContext();
  return useArtifactPriorityMutation({
    ambientQueryKeyRoots: [projectTreeKeys.all],
    queryClient,
    queryKeyRoots: [branchesKeys.lists(), branchesKeys.details()],
    surface,
    toast,
    write: dataSource.updatePriority?.bind(dataSource),
  });
}
