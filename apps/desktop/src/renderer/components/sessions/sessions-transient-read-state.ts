import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import {
  MAX_TRANSIENT_QUERY_RETRIES,
  queryRetryDelay,
} from "@repo/app/shared/query/query-client";
import type { FetchStatus } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isTransientSourceError } from "../../shared/transient-source-error.js";

type UsageErrorFlags = {
  usageError: boolean;
  usageErrorTransient: boolean;
  hasSummaryUsage: boolean;
};

export function readUsageErrorFlags(
  pageData: AgentSessionsPageData | undefined
): UsageErrorFlags {
  return {
    usageError: pageData?.usageError ?? false,
    usageErrorTransient: pageData?.usageErrorTransient ?? false,
    hasSummaryUsage: pageData?.usage !== undefined,
  };
}

type ListReadErrorInput = {
  isListError: boolean;
  listError: unknown;
  usageError: boolean;
  hasSummaryUsage: boolean;
  usageErrorTransient?: boolean;
  usageRecoveryExhausted?: boolean;
  transientRetriesExhausted?: boolean;
};

type ListReadErrorState = {
  isListErrorTransient: boolean;
  isListErrorTransientSource: boolean;
  isUsageErrorTransient: boolean;
  metricReadErrored: boolean;
  transientReadWithoutUsage: boolean;
};

export function classifyListReadErrorState({
  isListError,
  listError,
  usageError,
  hasSummaryUsage,
  usageErrorTransient,
  usageRecoveryExhausted,
  transientRetriesExhausted,
}: ListReadErrorInput): ListReadErrorState {
  const isListErrorTransientSource =
    isListError && isTransientSourceError(listError);
  const isListErrorTransient =
    isListErrorTransientSource && transientRetriesExhausted !== true;
  const isUsageErrorTransient =
    usageError &&
    usageErrorTransient === true &&
    usageRecoveryExhausted !== true;
  const metricReadErrored =
    (isListError && !isListErrorTransient) ||
    (usageError && !isUsageErrorTransient);
  const transientReadWithoutUsage =
    (isListErrorTransient || isUsageErrorTransient) && !hasSummaryUsage;
  return {
    isListErrorTransient,
    isListErrorTransientSource,
    isUsageErrorTransient,
    metricReadErrored,
    transientReadWithoutUsage,
  };
}

export function areTransientRetriesExhausted({
  isError,
  fetchStatus,
  failureCount,
}: {
  isError: boolean;
  fetchStatus: FetchStatus;
  failureCount: number;
}): boolean {
  return (
    isError &&
    fetchStatus === "idle" &&
    failureCount >= MAX_TRANSIENT_QUERY_RETRIES
  );
}

export function useUsageTransientRecovery({
  readGateOpen,
  usageError,
  usageErrorTransient,
  refetch,
}: {
  readGateOpen: boolean;
  usageError: boolean;
  usageErrorTransient: boolean;
  refetch: () => Promise<unknown>;
}): { usageRecoveryExhausted: boolean } {
  const candidate = readGateOpen && usageError && usageErrorTransient;
  const [attempts, setAttempts] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!candidate) {
      setAttempts(0);
      return;
    }
    if (attempts >= MAX_TRANSIENT_QUERY_RETRIES) {
      return;
    }
    let superseded = false;
    const timer = setTimeout(() => {
      timerRef.current = null;
      refetch()
        .catch(() => undefined)
        .finally(() => {
          if (!superseded) {
            setAttempts((current) => current + 1);
          }
        });
    }, queryRetryDelay(attempts));
    timerRef.current = timer;
    return () => {
      superseded = true;
      clearTimeout(timer);
      if (timerRef.current === timer) {
        timerRef.current = null;
      }
    };
  }, [candidate, attempts, refetch]);
  return { usageRecoveryExhausted: attempts >= MAX_TRANSIENT_QUERY_RETRIES };
}
