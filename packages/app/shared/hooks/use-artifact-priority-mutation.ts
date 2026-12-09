"use client";

import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import {
  type QueryClient,
  QueryClientContext,
  type QueryFilters,
  type QueryKey,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useContext, useRef } from "react";
import {
  type ArtifactCacheRoot,
  resolveArtifactCacheRoot,
} from "../lib/artifact-cache-roots";
import { patchCachedArtifactPriority } from "../lib/patch-cached-artifact-priority";
import {
  type MutationToastOptions,
  mutationToastMeta,
} from "../query/query-client";
import { useOrgScopeGuard } from "./use-org-scope-guard";

export type ArtifactPriorityMutationVariables = {
  artifactId: string;
  priority: Priority | null;
  expectedPriority?: Priority | null;
};

type PriorityCacheSnapshot = {
  org: string | null;
  entries: readonly PriorityCacheEntry[];
};

export type ArtifactPriorityMutation = UseMutationResult<
  void,
  unknown,
  ArtifactPriorityMutationVariables,
  PriorityCacheSnapshot
>;

export function useArtifactPriorityMutation({
  ambientQueryKeyRoots,
  queryClient: ownedQueryClient,
  queryKeyRoots,
  surface,
  toast,
  write,
}: {
  ambientQueryKeyRoots?: readonly ArtifactCacheRoot[];
  queryClient?: QueryClient;
  queryKeyRoots: readonly ArtifactCacheRoot[];
  surface: ArtifactPriorityEditSurface | undefined;
  toast?: MutationToastOptions;
  write:
    | ((id: string, input: UpdateArtifactPriorityRequest) => Promise<unknown>)
    | undefined;
}): ArtifactPriorityMutation {
  const queryClient = useQueryClient(ownedQueryClient);
  const ambientQueryClient = useContext(QueryClientContext);
  const targets = cacheTargets(
    { queryClient, queryKeyRoots },
    ambientQueryClient && ambientQueryKeyRoots
      ? { queryClient: ambientQueryClient, queryKeyRoots: ambientQueryKeyRoots }
      : undefined
  );
  const orgScope = useOrgScopeGuard();
  const inFlight = useRef({ count: 0, settledIds: new Set<string>() });
  return useMutation<
    void,
    unknown,
    ArtifactPriorityMutationVariables,
    PriorityCacheSnapshot
  >(
    {
      meta: mutationToastMeta(toast),
      mutationFn: async ({ artifactId, priority, expectedPriority }) => {
        if (!write) {
          throw new Error("This data source cannot write a priority");
        }
        await write(artifactId, {
          priority,
          ...(expectedPriority === undefined ? {} : { expectedPriority }),
          ...(surface === undefined ? {} : { surface }),
        });
      },
      onMutate: async ({ artifactId, priority }) => {
        inFlight.current.count += 1;
        const org = orgScope.capture();
        const filtered = targets.flatMap((target) =>
          target.queryKeyRoots.map((root) => ({
            client: target.queryClient,
            filter: resolveArtifactCacheRoot(root, artifactId),
          }))
        );
        await Promise.all(
          filtered.map(({ client, filter }) => client.cancelQueries(filter))
        );
        if (!orgScope.isStillCurrent(org)) {
          return { org, entries: [] };
        }
        const entries = filtered.flatMap(({ client, filter }) =>
          patchFilter(client, filter, artifactId, priority)
        );
        return { org, entries };
      },
      onError: (_error, { artifactId, expectedPriority }, context) => {
        if (!(context && orgScope.isStillCurrent(context.org))) {
          return;
        }
        if (expectedPriority !== undefined) {
          for (const target of targets) {
            for (const root of target.queryKeyRoots) {
              target.queryClient.setQueriesData(
                resolveArtifactCacheRoot(root, artifactId),
                (cached) =>
                  patchCachedArtifactPriority(
                    cached,
                    artifactId,
                    expectedPriority
                  )
              );
            }
          }
          return;
        }
        for (const entry of context.entries) {
          rollBackEntry(entry);
        }
      },
      onSettled: (_data, _error, { artifactId }, context) => {
        const run = inFlight.current;
        run.count = Math.max(0, run.count - 1);
        if (!(context && !orgScope.isStillCurrent(context.org))) {
          run.settledIds.add(artifactId);
        }
        if (run.count > 0) {
          return;
        }
        const settledIds = [...run.settledIds];
        run.settledIds.clear();
        for (const target of targets) {
          invalidatePriorityRoots(
            target.queryClient,
            target.queryKeyRoots,
            settledIds
          );
        }
      },
    },
    queryClient
  );
}

type PriorityCacheEntry = {
  client: QueryClient;
  queryKey: QueryKey;
  previous: unknown;
  optimistic: unknown;
  updateCount: number | undefined;
};

type PriorityCacheTarget = {
  queryClient: QueryClient;
  queryKeyRoots: readonly ArtifactCacheRoot[];
};

function cacheTargets(
  owned: PriorityCacheTarget,
  ambient: PriorityCacheTarget | undefined
): PriorityCacheTarget[] {
  if (!ambient) {
    return [owned];
  }
  if (ambient.queryClient === owned.queryClient) {
    return [
      {
        queryClient: owned.queryClient,
        queryKeyRoots: [...owned.queryKeyRoots, ...ambient.queryKeyRoots],
      },
    ];
  }
  return [owned, ambient];
}

function patchFilter(
  client: QueryClient,
  filter: QueryFilters,
  artifactId: string,
  priority: Priority | null
): PriorityCacheEntry[] {
  const previous = new Map(client.getQueriesData(filter));
  return client
    .setQueriesData(filter, (cached) =>
      patchCachedArtifactPriority(cached, artifactId, priority)
    )
    .map(([queryKey, optimistic]) => ({
      client,
      queryKey,
      previous: previous.get(queryKey),
      optimistic,
      updateCount: client.getQueryState(queryKey)?.dataUpdateCount,
    }));
}

function rollBackEntry(entry: PriorityCacheEntry): void {
  const { client, queryKey } = entry;
  if (
    client.getQueryData(queryKey) === entry.optimistic &&
    client.getQueryState(queryKey)?.dataUpdateCount === entry.updateCount
  ) {
    client.setQueryData(queryKey, entry.previous);
  }
}

function invalidatePriorityRoots(
  queryClient: QueryClient,
  queryKeyRoots: readonly ArtifactCacheRoot[],
  artifactIds: readonly string[]
) {
  if (artifactIds.length === 0) {
    return;
  }
  for (const root of queryKeyRoots) {
    if (typeof root === "function") {
      for (const artifactId of artifactIds) {
        queryClient.invalidateQueries(root(artifactId));
      }
    } else {
      queryClient.invalidateQueries({ queryKey: root });
    }
  }
}
