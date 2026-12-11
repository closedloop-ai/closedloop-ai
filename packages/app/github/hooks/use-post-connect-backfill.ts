"use client";

import type { GitHubBackfillResponse } from "@repo/api/src/types/github";
import {
  GitHubBackfillMode,
  GitHubBackfillRetryErrorCode,
  GitHubBackfillStatus,
} from "@repo/api/src/types/github";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { branchesKeys } from "../../branches/hooks/use-branches";
import { ApiError } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";
import { githubKeys } from "./use-github-integration";

const BACKFILL_POLL_INTERVAL_MS = 5000;

const BACKFILL_POLL_CEILING_MS = 6 * 60 * 1000;

const BACKFILL_ALREADY_RUNNING_STATUS = 429;

export type PostConnectBackfillInput = {
  enabled: boolean;
  claimStart: () => boolean;
  onError?: () => void;
};

export function usePostConnectBackfill({
  enabled,
  claimStart,
  onError,
}: PostConnectBackfillInput): void {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const pollStartedAtRef = useRef<number | null>(null);
  const [accepted, setAccepted] = useState(false);

  const acceptRun = useCallback(() => {
    pollStartedAtRef.current = Date.now();
    setAccepted(true);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    queryClient.invalidateQueries({ queryKey: githubKeys.all });
    queryClient.invalidateQueries({ queryKey: branchesKeys.all });
    if (!claimStart()) {
      acceptRun();
      return;
    }
    apiClient
      .post("/integrations/github/backfill", {
        mode: GitHubBackfillMode.Apply,
      })
      .then(acceptRun)
      .catch((error: unknown) => {
        if (isBackfillAlreadyRunning(error)) {
          acceptRun();
          return;
        }
        onError?.();
      })
      .finally(() => {
        queryClient.invalidateQueries({ queryKey: branchesKeys.all });
      });
  }, [acceptRun, apiClient, claimStart, enabled, onError, queryClient]);

  const statusQuery = useQuery({
    queryKey: githubKeys.backfill(),
    queryFn: () =>
      apiClient.get<GitHubBackfillResponse>("/integrations/github/backfill"),
    enabled: accepted,
    refetchInterval: (query) => {
      if (query.state.status === "error") {
        return false;
      }
      if (query.state.data?.summary.status !== GitHubBackfillStatus.Running) {
        return false;
      }
      return hasExceededPollCeiling(pollStartedAtRef.current)
        ? false
        : BACKFILL_POLL_INTERVAL_MS;
    },
  });

  const { dataUpdatedAt } = statusQuery;
  useEffect(() => {
    if (!(accepted && dataUpdatedAt)) {
      return;
    }
    queryClient.invalidateQueries({ queryKey: branchesKeys.all });
  }, [accepted, dataUpdatedAt, queryClient]);
}

function isBackfillAlreadyRunning(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === BACKFILL_ALREADY_RUNNING_STATUS &&
    error.code === GitHubBackfillRetryErrorCode.Deferred
  );
}

function hasExceededPollCeiling(startedAt: number | null): boolean {
  if (startedAt === null) {
    return false;
  }
  return Date.now() - startedAt > BACKFILL_POLL_CEILING_MS;
}
