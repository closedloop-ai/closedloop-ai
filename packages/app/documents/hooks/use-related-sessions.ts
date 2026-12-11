"use client";

import {
  RELATED_SESSIONS_BATCH_ROUTE,
  RELATED_SESSIONS_PAGE_ARTIFACT_CAP,
  type RelatedSessionSummary,
  type RelatedSessionsBatchRequest,
  type RelatedSessionsBatchResponse,
  type RelatedSessionsResult,
} from "@repo/api/src/types/related-session";
import { relatedSessionsScopeResponseSchema } from "@repo/api/src/types/related-session-schema";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { useIncrementalBatchRead } from "../../shared/hooks/use-incremental-batch-read";
import { usePagedListIdentity } from "../../shared/hooks/use-paged-list-source";

export const relatedSessionKeys = {
  all: ["related-sessions"] as const,
  list: (artifactId: string) =>
    [...relatedSessionKeys.all, artifactId] as const,
};

export function useRelatedSessions(artifactId: string, enabled = true) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: relatedSessionKeys.list(artifactId),
    queryFn: () =>
      apiClient.get<RelatedSessionsResult>(
        `/artifacts/${artifactId}/related-sessions`
      ),
    enabled,
  });
}

export function useRelatedSessionsPage(
  artifactIds: readonly string[],
  enabled: boolean
) {
  const apiClient = useApiClient();
  const identity = usePagedListIdentity();
  return useIncrementalBatchRead<
    RelatedSessionsResult,
    RelatedSessionsBatchResponse
  >({
    artifactIds,
    enabled,
    queryScope: [
      ...relatedSessionKeys.all,
      "page",
      identity.deploymentId,
      identity.orgId,
    ],
    read: async (ids) => {
      const results: RelatedSessionsBatchResponse["results"] = {};
      for (
        let offset = 0;
        offset < ids.length;
        offset += RELATED_SESSIONS_PAGE_ARTIFACT_CAP
      ) {
        const response = await apiClient.post<RelatedSessionsBatchResponse>(
          RELATED_SESSIONS_BATCH_ROUTE,
          {
            artifactIds: ids.slice(
              offset,
              offset + RELATED_SESSIONS_PAGE_ARTIFACT_CAP
            ),
          }
        );
        Object.assign(results, response.results);
      }
      return new Map(Object.entries(results));
    },
    fromValues: (values) => ({ results: Object.fromEntries(values) }),
    toValues: (response) => new Map(Object.entries(response.results)),
  });
}

export function useRelatedSessionsMatches(
  artifactIds: readonly string[],
  sessionArtifactIds: readonly string[],
  enabled: boolean
) {
  const apiClient = useApiClient();
  const identity = usePagedListIdentity();
  const selected = [...new Set(sessionArtifactIds)].sort();
  return useIncrementalBatchRead<true, { matchingArtifactIds: string[] }>({
    artifactIds,
    enabled: enabled && selected.length > 0,
    queryScope: [...relatedSessionKeys.all, "matches", identity, selected],
    read: async (ids) => {
      const matches = new Map<string, true>();
      for (
        let start = 0;
        start < selected.length;
        start += RELATED_SESSIONS_PAGE_ARTIFACT_CAP
      ) {
        const sessionIds = selected.slice(
          start,
          start + RELATED_SESSIONS_PAGE_ARTIFACT_CAP
        );
        for (
          let offset = 0;
          offset < ids.length;
          offset += RELATED_SESSIONS_PAGE_ARTIFACT_CAP
        ) {
          const result = await readRelatedSessionsScope(apiClient, {
            artifactIds: ids.slice(
              offset,
              offset + RELATED_SESSIONS_PAGE_ARTIFACT_CAP
            ),
            sessionArtifactIds: sessionIds,
          });
          for (const [id, entry] of Object.entries(result.results)) {
            if (entry.total > 0) {
              matches.set(id, true);
            }
          }
        }
      }
      return matches;
    },
    fromValues: (values) => ({ matchingArtifactIds: [...values.keys()] }),
    toValues: (response) =>
      new Map(response.matchingArtifactIds.map((id) => [id, true])),
  });
}

export function useRelatedSessionsSearch(
  artifactIds: readonly string[],
  searchText: string,
  enabled: boolean
) {
  const apiClient = useApiClient();
  const identity = usePagedListIdentity();
  const search = searchText.trim();
  return useIncrementalBatchRead<
    readonly RelatedSessionChoice[],
    RelatedSessionSearchResults
  >({
    artifactIds,
    enabled: enabled && search.length > 0,
    queryScope: [...relatedSessionKeys.all, "search", identity, search],
    read: async (ids) => {
      const evidence = new Map<string, RelatedSessionChoice[]>();
      for (
        let offset = 0;
        offset < ids.length;
        offset += RELATED_SESSIONS_PAGE_ARTIFACT_CAP
      ) {
        const artifactIds = ids.slice(
          offset,
          offset + RELATED_SESSIONS_PAGE_ARTIFACT_CAP
        );
        const result = await readRelatedSessionsScope(apiClient, {
          artifactIds,
          sessionSearch: search,
        });
        for (const id of artifactIds) {
          const items = result.results[id]?.items ?? [];
          evidence.set(
            id,
            items.map(({ sessionArtifactId, name, slug }) => ({
              sessionArtifactId,
              name,
              slug,
            }))
          );
        }
      }
      return evidence;
    },
    fromValues: relatedSessionSearchResults,
    toValues: ({ itemsByArtifact }) => new Map(Object.entries(itemsByArtifact)),
  });
}

async function readRelatedSessionsScope(
  apiClient: ReturnType<typeof useApiClient>,
  request: RelatedSessionsBatchRequest
): Promise<RelatedSessionsBatchResponse> {
  const response = relatedSessionsScopeResponseSchema.parse(
    await apiClient.post<unknown>(RELATED_SESSIONS_BATCH_ROUTE, request)
  );
  const scopeMatches = request.sessionArtifactIds
    ? JSON.stringify(response.appliedSessionArtifactIds?.slice().sort()) ===
      JSON.stringify(request.sessionArtifactIds.slice().sort())
    : response.appliedSessionSearch === request.sessionSearch;
  if (
    !scopeMatches ||
    request.artifactIds.some((id) => response.results[id] === undefined)
  ) {
    throw new Error("Invalid Related Sessions filter scope");
  }
  return response;
}

type RelatedSessionChoice = Pick<
  RelatedSessionSummary,
  "sessionArtifactId" | "name" | "slug"
>;

type RelatedSessionSearchResults = {
  items: RelatedSessionChoice[];
  itemsByArtifact: Record<string, readonly RelatedSessionChoice[]>;
};

function relatedSessionSearchResults(
  values: ReadonlyMap<string, readonly RelatedSessionChoice[]>
): RelatedSessionSearchResults {
  const items = new Map<string, RelatedSessionChoice>();
  for (const choices of values.values()) {
    for (const item of choices) {
      items.set(item.sessionArtifactId, item);
    }
  }
  return {
    items: [...items.values()],
    itemsByArtifact: Object.fromEntries(values),
  };
}
