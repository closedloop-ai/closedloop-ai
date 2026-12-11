"use client";

import {
  type ArtifactLink,
  type ArtifactLinkPage,
  type ArtifactLinkWithEndpoints,
  type CreateArtifactLinkInput,
  LinkDirection,
  LinkQueryMode,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { CustomFieldReferenceSearchResponse } from "@repo/api/src/types/custom-field";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  type UseMutationOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { documentKeys } from "./document-keys";

export const artifactLinkKeys = {
  all: ["artifact-links"] as const,
  lists: () => [...artifactLinkKeys.all, "list"] as const,
  list: (filters: Record<string, unknown>) =>
    [...artifactLinkKeys.lists(), filters] as const,
  linkedBranches: () => [...artifactLinkKeys.all, "linked-branches"] as const,
};

export function useResolvedArtifactLinks(
  artifactId: string,
  options?: Omit<
    UseQueryOptions<ArtifactLinkWithEndpoints[]>,
    "queryKey" | "queryFn"
  > & {
    direction?: LinkDirection;
    linkType?: LinkType;
    mode?: LinkQueryMode;
    maxDepth?: number;
    branchMeasurements?: boolean;
  }
) {
  const apiClient = useApiClient();
  const {
    direction = LinkDirection.Both,
    linkType,
    mode,
    maxDepth,
    branchMeasurements,
    ...queryOptions
  } = options ?? {};

  return useQuery({
    queryKey: artifactLinkKeys.list({
      artifactId,
      direction,
      linkType,
      mode,
      maxDepth,
      branchMeasurements,
      resolved: true,
    }),
    queryFn: () => {
      const baseParams = new URLSearchParams();
      baseParams.set("artifactId", artifactId);
      baseParams.set("direction", direction);
      if (linkType) {
        baseParams.set("linkType", linkType);
      }
      if (mode) {
        baseParams.set("mode", mode);
      }
      if (maxDepth !== undefined) {
        baseParams.set("maxDepth", String(maxDepth));
      }
      if (branchMeasurements) {
        baseParams.set("branchMeasurements", "true");
      }
      baseParams.set("paginated", "true");
      return fetchAllResolvedLinkPages(apiClient, baseParams);
    },
    enabled: !!artifactId,
    staleTime: 5 * 60 * 1000,
    ...queryOptions,
  });
}

export function useCreateArtifactLink(
  options?: Pick<
    UseMutationOptions<ArtifactLink, Error, CreateArtifactLinkInput>,
    "onError"
  >
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: CreateArtifactLinkInput) =>
      apiClient.post<ArtifactLink>("/artifact-links", input),
    onSuccess: (_link, input) => {
      queryClient.invalidateQueries({ queryKey: artifactLinkKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: artifactLinkKeys.linkedBranches(),
      });
      queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });
      if (input.linkType === LinkType.Produces) {
        queryClient.invalidateQueries({
          queryKey: projectArtifactBoardPageKeys.all,
        });
      }
      if (input.linkType === LinkType.Blocks) {
        invalidateLinkCountingLists(queryClient);
      }
    },
    ...options,
  });
}

export function useDeleteArtifactLink() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/artifact-links/${id}`),
    onSuccess: (_deleted, id) => {
      const linkType = cachedLinkType(queryClient, id);
      queryClient.invalidateQueries({ queryKey: artifactLinkKeys.all });
      queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });
      if (linkType === undefined || linkType === LinkType.Produces) {
        queryClient.invalidateQueries({
          queryKey: projectArtifactBoardPageKeys.all,
        });
      }
      if (linkType === undefined || linkType === LinkType.Blocks) {
        invalidateLinkCountingLists(queryClient);
      }
    },
  });
}

export function invalidateArtifactLinkQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  artifactId: string
) {
  const links = queryClient.invalidateQueries({
    queryKey: artifactLinkKeys.lists(),
    predicate: (query) => {
      if (query.queryKey.length !== 3) {
        return false;
      }
      const [, , filters] = query.queryKey as ReturnType<
        typeof artifactLinkKeys.list
      >;
      if (!filters.resolved) {
        return false;
      }
      if (filters.artifactId === artifactId) {
        return true;
      }
      const data = query.state.data as ArtifactLinkWithEndpoints[];
      if (!Array.isArray(data)) {
        return false;
      }
      return data.some(
        (link) => link.sourceId === artifactId || link.targetId === artifactId
      );
    },
  });

  return Promise.all([
    links,
    queryClient.invalidateQueries({ queryKey: projectTreeKeys.all }),
  ]).then(() => undefined);
}

async function fetchAllResolvedLinkPages(
  apiClient: ApiClient,
  baseParams: URLSearchParams
): Promise<ArtifactLinkWithEndpoints[]> {
  const all: ArtifactLinkWithEndpoints[] = [];
  let cursor: string | undefined;
  let snapshotId: string | undefined;

  for (;;) {
    const params = new URLSearchParams(baseParams);
    if (cursor !== undefined) {
      params.set("cursor", cursor);
      if (snapshotId !== undefined) {
        params.set("snapshotId", snapshotId);
      }
    }
    const response = await apiClient.get<
      ArtifactLinkPage | ArtifactLinkWithEndpoints[]
    >(`/artifact-links/resolved?${params.toString()}`);
    const page: ArtifactLinkPage = Array.isArray(response)
      ? { items: response }
      : response;
    all.push(...page.items);

    const next = page.nextCursor;
    if (next === undefined || next === cursor) {
      return all;
    }
    cursor = next;
    snapshotId = page.snapshotId;
  }
}

export function useArtifactLinkCandidateSearch() {
  const apiClient = useApiClient();
  return useCallback(
    (artifactId: string, query: string) =>
      apiClient.get<CustomFieldReferenceSearchResponse>(
        `/artifact-links/candidates?${new URLSearchParams({ artifactId, query })}`
      ),
    [apiClient]
  );
}

export const ISSUE_CANVAS_LINKS_READ = {
  direction: LinkDirection.Both,
  mode: LinkQueryMode.Direct,
  branchMeasurements: true,
} as const;

function invalidateLinkCountingLists(
  queryClient: ReturnType<typeof useQueryClient>
) {
  queryClient.invalidateQueries({ queryKey: documentKeys.lists() });
}

function cachedLinkType(
  queryClient: ReturnType<typeof useQueryClient>,
  linkId: string
): LinkType | undefined {
  for (const [, data] of queryClient.getQueriesData<readonly ArtifactLink[]>({
    queryKey: artifactLinkKeys.all,
  })) {
    const link = Array.isArray(data)
      ? data.find((cached) => cached.id === linkId)
      : undefined;
    if (link) {
      return link.linkType;
    }
  }
  return undefined;
}
