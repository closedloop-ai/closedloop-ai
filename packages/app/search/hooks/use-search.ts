"use client";

import type {
  GlobalSearchResponse,
  SearchMode,
  UnifiedSearchResponse,
} from "@repo/api/src/types/search";
import {
  MAX_UNIFIED_SEARCH_LIMIT,
  SearchMode as SearchModeValues,
  unifiedSearchResponseSchema,
} from "@repo/api/src/types/search";
import type { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { clamp } from "@repo/api/src/utils/math";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { ApiError, getErrorMessage } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";
import {
  isOfferedSearchHit,
  type OfferedSearchHit,
} from "../lib/search-display";

export const searchKeys = {
  all: ["search"] as const,
  query: (q: string) => [...searchKeys.all, "q", q] as const,
  tag: (tagId: string) => [...searchKeys.all, "tag", tagId] as const,
  unified: (params: UnifiedSearchKeyParams) =>
    [...searchKeys.all, "unified", params] as const,
};

type UseGlobalSearchParams = {
  query?: string;
  tagId?: string;
};

export function useGlobalSearch(
  params: UseGlobalSearchParams,
  options?: Omit<UseQueryOptions<GlobalSearchResponse>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();
  const trimmed = (params.query ?? "").trim();
  const tagId = params.tagId?.trim();

  const isTagSearch = !!tagId;
  const isTextSearch = !!trimmed;

  const queryKey = isTagSearch
    ? searchKeys.tag(tagId)
    : searchKeys.query(trimmed);

  const queryFn = isTagSearch
    ? () =>
        apiClient.get<GlobalSearchResponse>(
          `/search?tagId=${encodeURIComponent(tagId)}`
        )
    : () =>
        apiClient.get<GlobalSearchResponse>(
          `/search?q=${encodeURIComponent(trimmed)}`
        );

  return useQuery({
    queryKey,
    queryFn,
    enabled: isTagSearch || isTextSearch,
    staleTime: 30_000,
    ...options,
  });
}

type UnifiedSearchKeyParams = {
  query: string;
  mode: SearchMode;
  types: SearchEntityType[];
  limit: number | undefined;
};

export type UseUnifiedSearchParams = {
  query?: string;
  mode?: SearchMode;
  types?: SearchEntityType[];
  limit?: number;
};

export function useUnifiedSearch(
  params: UseUnifiedSearchParams,
  options?: Omit<
    UseQueryOptions<OfferedUnifiedSearchResponse>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();
  const trimmed = (params.query ?? "").trim();
  const mode = params.mode ?? SearchModeValues.Fulltext;
  const types = params.types ?? [];
  const limit = normalizeUnifiedSearchLimit(params.limit);

  const isEnabled = trimmed.length >= MIN_UNIFIED_QUERY_LENGTH;

  const queryKey = searchKeys.unified({
    query: trimmed,
    mode,
    types,
    limit,
  });

  const queryFn = async (): Promise<OfferedUnifiedSearchResponse> => {
    const search = new URLSearchParams();
    search.set("q", trimmed);
    search.set("mode", mode);
    for (const type of types) {
      search.append("types", type);
    }
    if (limit !== undefined) {
      search.set("limit", String(limit));
    }
    const response = await apiClient.get<UnifiedSearchResponse>(
      `/search?${search.toString()}`
    );
    const parsed = unifiedSearchResponseSchema.parse(response);
    return { ...parsed, results: parsed.results.filter(isOfferedSearchHit) };
  };

  return useQuery({
    queryKey,
    queryFn,
    enabled: isEnabled,
    staleTime: 30_000,
    ...options,
  });
}

export const MIN_UNIFIED_QUERY_LENGTH = 2;

export function isSearchFilterError(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === SEARCH_FILTER_ERROR_STATUS
  );
}

const SEARCH_FILTER_ERROR_STATUS = 400;

export type SearchPanelState = {
  results: OfferedSearchHit[];
  isLoading: boolean;
  isRetrying: boolean;
  isError: boolean;
  filterErrorMessage: string | undefined;
  nextCursor: string | null | undefined;
  refetch: () => void;
};

export function useSearchPanelState(
  params: UseUnifiedSearchParams
): SearchPanelState {
  const { data, isLoading, isFetching, isError, error, refetch } =
    useUnifiedSearch(params);

  const filterErrorMessage = isSearchFilterError(error)
    ? getErrorMessage(error)
    : undefined;

  return {
    results: data?.results ?? [],
    isLoading,
    isRetrying: isError && isFetching,
    isError,
    filterErrorMessage,
    nextCursor: data?.nextCursor,
    refetch: () => {
      refetch();
    },
  };
}

function normalizeUnifiedSearchLimit(
  raw: number | undefined
): number | undefined {
  if (raw === undefined || Number.isNaN(raw)) {
    return undefined;
  }
  return clamp(Math.floor(raw), 1, MAX_UNIFIED_SEARCH_LIMIT);
}

export type OfferedUnifiedSearchResponse = Omit<
  UnifiedSearchResponse,
  "results"
> & {
  results: OfferedSearchHit[];
};
