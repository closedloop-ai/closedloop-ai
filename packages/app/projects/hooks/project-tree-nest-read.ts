import {
  type ProjectTreeResponse,
  parseProjectTreeResponse,
} from "@repo/api/src/types/project-tree";
import type { QueryClient } from "@tanstack/react-query";
import { projectTreeKeys } from "./project-tree-keys";
import { projectTreePath } from "./use-project-tree";

export type ProjectTreeReader = (path: string) => Promise<unknown>;

const NEST_CHECK_TREE_STALE_MS = 30_000;

export function startProjectTreeNestRead(
  queryClient: QueryClient,
  readTree: ProjectTreeReader,
  projectId: string
): void {
  settleProjectTreeNestRead(queryClient, readTree, projectId).catch(
    () => undefined
  );
}

export function cachedProjectTreeForNest(
  queryClient: QueryClient,
  projectId: string
): ProjectTreeResponse | undefined {
  return queryClient.getQueryData<ProjectTreeResponse>(
    projectTreeKeys.detail(projectId)
  );
}

export function settleProjectTreeNestRead(
  queryClient: QueryClient,
  readTree: ProjectTreeReader,
  projectId: string
): Promise<void> {
  return queryClient
    .fetchQuery({
      queryKey: projectTreeKeys.detail(projectId),
      queryFn: async () =>
        parseProjectTreeResponse(await readTree(projectTreePath(projectId))),
      retry: false,
      staleTime: NEST_CHECK_TREE_STALE_MS,
    })
    .then(
      () => undefined,
      () => undefined
    );
}
