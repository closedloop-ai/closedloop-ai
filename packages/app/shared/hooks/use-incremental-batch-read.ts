"use client";

import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

export function useIncrementalBatchRead<T, TResult>({
  artifactIds,
  enabled,
  queryScope,
  read,
  fromValues,
  toValues,
  queryClient,
}: {
  artifactIds: readonly string[];
  enabled: boolean;
  queryScope: readonly unknown[];
  read: (ids: readonly string[]) => Promise<ReadonlyMap<string, T>>;
  fromValues: (values: ReadonlyMap<string, T>) => TResult;
  toValues: (result: TResult) => ReadonlyMap<string, T>;
  queryClient?: QueryClient;
}) {
  const client = useQueryClient(queryClient);
  const scopeKey = JSON.stringify(queryScope);
  const idKey = JSON.stringify([...new Set(artifactIds)].sort());
  const ids = useMemo<string[]>(() => JSON.parse(idKey), [idKey]);
  const cache = useMemo(
    () => ({
      scopeKey,
      coveredIds: new Set<string>(),
      values: new Map<string, T>(),
    }),
    [scopeKey]
  );
  const stableScope = useMemo<readonly unknown[]>(
    () => JSON.parse(scopeKey),
    [scopeKey]
  );
  const queryKey = useMemo(
    () => [...stableScope, ids] as const,
    [stableScope, ids]
  );
  const query = useQuery(
    {
      queryKey,
      enabled: enabled && ids.length > 0,
      staleTime: 0,
      initialData:
        cache.coveredIds.size > 0
          ? fromValues(visibleValues(ids, cache.values))
          : undefined,
      initialDataUpdatedAt: 0,
      queryFn: async (): Promise<TResult> => {
        const hasFetchedCurrentCohort = Boolean(
          client.getQueryState(queryKey)?.dataUpdatedAt
        );
        const requested = hasFetchedCurrentCohort
          ? ids
          : ids.filter((id) => !cache.coveredIds.has(id));
        const values = visibleValues(ids, cache.values);
        for (const id of requested) {
          values.delete(id);
        }
        for (const [id, value] of requested.length > 0
          ? await read(requested)
          : []) {
          values.set(id, value);
        }
        return fromValues(values);
      },
    },
    client
  );
  useEffect(() => {
    if (!(query.isSuccess && query.data && query.dataUpdatedAt > 0)) {
      return;
    }
    for (const id of ids) {
      cache.values.delete(id);
      cache.coveredIds.add(id);
    }
    for (const [id, value] of toValues(query.data)) {
      cache.values.set(id, value);
    }
  }, [cache, ids, query.data, query.dataUpdatedAt, query.isSuccess, toValues]);
  return query;
}

function visibleValues<T>(
  ids: readonly string[],
  values: ReadonlyMap<string, T>
): Map<string, T> {
  const visible = new Map<string, T>();
  for (const id of ids) {
    const value = values.get(id);
    if (value !== undefined) {
      visible.set(id, value);
    }
  }
  return visible;
}
