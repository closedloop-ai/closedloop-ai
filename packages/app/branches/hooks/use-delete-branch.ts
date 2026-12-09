"use client";

import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { invalidateArtifactLinkQueries } from "@repo/app/documents/hooks/use-artifact-links";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  type MutationToastOptions,
  mutationToastMeta,
} from "@repo/app/shared/query/query-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBranchesInjectedQueryClient } from "../data-source/provider";
import { branchRowQueryKeys } from "./branch-query-keys";

export function useDeleteBranch(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const branchesQueryClient = useBranchesInjectedQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/branches/${id}`),
    onSuccess: (_, id) => {
      for (const client of new Set([queryClient, branchesQueryClient])) {
        client?.invalidateQueries({ queryKey: branchRowQueryKeys.lists });
      }
      queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });
      queryClient.invalidateQueries({ queryKey: documentKeys.all });
      queryClient.invalidateQueries({
        queryKey: projectArtifactBoardPageKeys.all,
      });
      invalidateArtifactLinkQueries(queryClient, id);
    },
  });
}
