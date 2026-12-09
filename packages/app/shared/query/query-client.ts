"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import {
  type DefaultError,
  type DefaultedQueryObserverOptions,
  hashKey,
  type NetworkMode,
  QueryCache,
  QueryClient,
  type QueryClientConfig,
  type QueryKey,
  type QueryObserverOptions,
} from "@tanstack/react-query";
import { ApiError, getFriendlyError } from "../api/api-error";
import { publishAuthRejectionForQuery } from "./auth-rejection-store";

export type ErrorToastAction = { label: string; onClick: () => void };

export type MutationToastOptions = {
  suppressDefaultErrorToast?: boolean;
};

export function mutationToastMeta(
  options?: Readonly<MutationToastOptions>
): { suppressDefaultErrorToast: true } | undefined {
  return options?.suppressDefaultErrorToast === true
    ? { suppressDefaultErrorToast: true }
    : undefined;
}

export function toastMutationError(error: unknown, action?: ErrorToastAction) {
  const friendly = getFriendlyError(error);
  toast.error(friendly.title, {
    description: friendly.description,
    ...(action ? { action } : {}),
  });
}

export type MakeQueryClientOptions = {
  staleTime?: number;
  refetchOnWindowFocus?: boolean;
  refetchOnReconnect?: boolean;
  gcTime?: number;
  networkMode?: NetworkMode;
};

export const MAX_TRANSIENT_QUERY_RETRIES = 2;

export const QUERY_RETRY_BASE_DELAY_MS = 1000;

export const QUERY_RETRY_MAX_DELAY_MS = 30_000;

export const DEFAULT_QUERY_STALE_TIME_MS = 60 * 1000;

export const FOCUS_REFETCH_ERROR_COOLDOWN_MS = 60 * 1000;

export const DEFAULT_QUERY_GC_TIME_MS = 5 * 60 * 1000;

export const LIST_QUERY_GC_TIME_MS = 30 * 60 * 1000;

export const LIST_QUERY_KEY_SEGMENT = "list";

export function isResponseBackedError(error: unknown): boolean {
  if (error !== null && typeof error === "object" && "status" in error) {
    const status = (error as { status: unknown }).status;
    return typeof status === "number" && status >= 100 && status < 600;
  }
  return false;
}

export function shouldRetryQuery(failureCount: number, error: unknown) {
  if (error instanceof ApiError && error.isTimeout()) {
    return false;
  }
  if (isResponseBackedError(error)) {
    return false;
  }
  return failureCount < MAX_TRANSIENT_QUERY_RETRIES;
}

export function queryRetryDelay(attemptIndex: number) {
  return Math.min(
    QUERY_RETRY_BASE_DELAY_MS * 2 ** attemptIndex,
    QUERY_RETRY_MAX_DELAY_MS
  );
}

export function shouldRefetchOnFocus(query: {
  state: { status: string; errorUpdatedAt: number };
}): boolean {
  if (query.state.status !== "error") {
    return true;
  }
  return (
    Date.now() - query.state.errorUpdatedAt >= FOCUS_REFETCH_ERROR_COOLDOWN_MS
  );
}

export function isListQueryKey(queryKey: QueryKey): boolean {
  return Array.isArray(queryKey) && queryKey[1] === LIST_QUERY_KEY_SEGMENT;
}

class ListScopedQueryClient extends QueryClient {
  defaultQueryOptions<
    TQueryFnData = unknown,
    TError = DefaultError,
    TData = TQueryFnData,
    TQueryData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = never,
  >(
    options:
      | QueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey,
          TPageParam
        >
      | DefaultedQueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey
        >
  ): DefaultedQueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryData,
    TQueryKey
  > {
    const defaulted = super.defaultQueryOptions(options);
    if (
      options.gcTime === undefined &&
      defaulted.gcTime === DEFAULT_QUERY_GC_TIME_MS &&
      isListQueryKey(defaulted.queryKey)
    ) {
      defaulted.gcTime = LIST_QUERY_GC_TIME_MS;
    }
    return defaulted;
  }
}

type QueryCacheScopeHolder = { current: string };

const queryCacheScopes = new WeakMap<QueryClient, QueryCacheScopeHolder>();

const ANONYMOUS_SCOPE_PREFIX = "anonymous:";

let anonymousScopeCount = 0;

function nextAnonymousScope(): string {
  anonymousScopeCount += 1;
  return `${ANONYMOUS_SCOPE_PREFIX}${anonymousScopeCount}`;
}

export function setQueryCacheScope(
  client: QueryClient,
  scope: string | null
): void {
  const holder = queryCacheScopes.get(client);
  if (holder === undefined) {
    return;
  }
  if (scope !== null) {
    holder.current = scope;
    return;
  }
  if (!holder.current.startsWith(ANONYMOUS_SCOPE_PREFIX)) {
    holder.current = nextAnonymousScope();
  }
}

export function makeQueryClient(options?: MakeQueryClientOptions) {
  const scope: QueryCacheScopeHolder = { current: nextAnonymousScope() };
  const config: QueryClientConfig = {
    queryCache: new QueryCache({
      onError: (error, query) => {
        publishAuthRejectionForQuery(error, query.meta);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: options?.staleTime ?? DEFAULT_QUERY_STALE_TIME_MS,
        gcTime: options?.gcTime ?? DEFAULT_QUERY_GC_TIME_MS,
        refetchOnWindowFocus:
          options?.refetchOnWindowFocus ?? shouldRefetchOnFocus,
        refetchOnReconnect: options?.refetchOnReconnect ?? true,
        networkMode: options?.networkMode,
        retry: shouldRetryQuery,
        retryDelay: queryRetryDelay,
        queryKeyHashFn: (queryKey: QueryKey) =>
          `${scope.current}|${hashKey(queryKey)}`,
      },
      mutations: {
        networkMode: options?.networkMode,
        retry: false,
        onError: (error, _variables, _onMutateResult, mutation) => {
          if (mutation?.meta?.suppressDefaultErrorToast === true) {
            return;
          }
          toastMutationError(error);
        },
      },
    },
  };
  const client =
    options?.gcTime === undefined
      ? new ListScopedQueryClient(config)
      : new QueryClient(config);
  queryCacheScopes.set(client, scope);
  return client;
}

const UNWIRED_QUERY_CACHE_SCOPE = "unwired";

export function currentQueryCacheScope(client: QueryClient): string {
  return queryCacheScopes.get(client)?.current ?? UNWIRED_QUERY_CACHE_SCOPE;
}
