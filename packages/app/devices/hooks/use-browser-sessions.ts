"use client";

import {
  BROWSER_SESSION_PAGE_LIMIT_DEFAULT,
  BrowserSessionErrorCode,
  type BrowserSessionListResponse,
  type BrowserSessionRevokeResponse,
} from "@repo/api/src/types/browser-session";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";

export type BrowserSessionsPageBounds = {
  limit?: number;
  offset?: number;
};

export const browserSessionKeys = {
  all: ["browser-sessions"] as const,
  list: (limit: number, offset: number) =>
    [...browserSessionKeys.all, "list", limit, offset] as const,
};

const SUPPRESS_DEFAULT_ERROR_TOAST = {
  suppressDefaultErrorToast: true,
} as const;

export function useBrowserSessions(
  bounds: BrowserSessionsPageBounds = {},
  options?: Omit<
    UseQueryOptions<BrowserSessionListResponse>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();
  const limit = bounds.limit ?? BROWSER_SESSION_PAGE_LIMIT_DEFAULT;
  const offset = bounds.offset ?? 0;

  return useQuery({
    queryKey: browserSessionKeys.list(limit, offset),
    queryFn: () =>
      apiClient.get<BrowserSessionListResponse>(
        `/settings/browser-sessions?${new URLSearchParams({
          limit: String(limit),
          offset: String(offset),
        }).toString()}`
      ),
    ...options,
  });
}

export function useRevokeBrowserSession() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: (sessionId: string) =>
      apiClient.delete<BrowserSessionRevokeResponse>(
        `/settings/browser-sessions/${encodeURIComponent(sessionId)}`
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: browserSessionKeys.all });
    },
    onError: (error) => {
      if (isRevokedSessionAlreadyGone(error)) {
        queryClient.invalidateQueries({ queryKey: browserSessionKeys.all });
      }
    },
  });
}

function isRevokedSessionAlreadyGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === BrowserSessionErrorCode.SessionNotFound
  );
}
