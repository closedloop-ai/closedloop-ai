import { SESSION_URL_OWNED_WINDOW_PARAMS } from "@repo/app/agents/lib/session-custom-date-window";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import { useLoadingStall } from "@repo/app/shared/hooks/use-loading-stall";
import {
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "@repo/app/shared/lib/format-utils";
import type { LoadingStallPhase } from "@repo/app/shared/lib/loading-stall-phase";
import { useCallback, useEffect, useRef, useState } from "react";
import { SESSIONS_LIST_STALL_THRESHOLDS } from "./sessions-list-stall-thresholds";

export function useSessionsListRecovery({
  cancelPageDataRead,
  isBlockingLoad,
  isListScopeDefault,
  isPageDataFetching,
  setFacetFilters,
  setDateRange,
  replaceListParams,
  searchParam,
  recheckLocalSource,
  refetchPageData,
}: {
  cancelPageDataRead: () => void;
  isBlockingLoad: boolean;
  isListScopeDefault: boolean;
  isPageDataFetching: boolean;
  setFacetFilters: (filters: SessionFacetFilters) => void;
  setDateRange: (range: DateRange) => void;
  replaceListParams: (
    page: number,
    extraParamsToStrip?: readonly string[]
  ) => void;
  searchParam: string;
  recheckLocalSource: () => void;
  refetchPageData: () => Promise<unknown>;
}): SessionsListRecovery {
  const isListScopeDefaultRef = useRef(isListScopeDefault);
  isListScopeDefaultRef.current = isListScopeDefault;
  const cancelPageDataReadRef = useRef(cancelPageDataRead);
  cancelPageDataReadRef.current = cancelPageDataRead;

  const handleClearFilters = useCallback(() => {
    setFacetFilters(DEFAULT_SESSION_FACET_FILTERS);
    setDateRange(DEFAULT_DATE_RANGE);
    replaceListParams(0, [searchParam, ...SESSION_URL_OWNED_WINDOW_PARAMS]);
  }, [replaceListParams, searchParam, setDateRange, setFacetFilters]);

  const pendingResetRef = useRef<PendingReset | null>(null);
  useEffect(() => {
    const pending = pendingResetRef.current;
    if (pending === null) {
      return;
    }
    pending.commits += 1;
    if (isPageDataFetching) {
      pending.sawFetch = true;
      return;
    }
    if (pending.sawFetch || pending.commits > 1) {
      pendingResetRef.current = null;
      pending.resolve();
    }
  });

  const handleClearFiltersAndReload = useCallback(() => {
    const wasAlreadyDefault = isListScopeDefaultRef.current;
    handleClearFilters();
    if (wasAlreadyDefault) {
      cancelPageDataReadRef.current();
      return refetchPageData().then(
        () => undefined,
        () => undefined
      );
    }
    return new Promise<void>((resolve) => {
      const superseded = pendingResetRef.current;
      pendingResetRef.current = {
        commits: 0,
        resolve: () => {
          superseded?.resolve();
          resolve();
        },
        sawFetch: false,
      };
    });
  }, [handleClearFilters, refetchPageData]);

  const [retryToken, setRetryToken] = useState(0);
  const retryInFlight = useRef<Promise<unknown> | null>(null);
  const handleRetry = useCallback(() => {
    if (retryInFlight.current) {
      return retryInFlight.current;
    }
    if (isBlockingLoad || isPageDataFetching) {
      return Promise.resolve();
    }
    recheckLocalSource();
    setRetryToken((token) => token + 1);
    const pending = Promise.resolve(refetchPageData()).catch(() => undefined);
    retryInFlight.current = pending;
    return pending.finally(() => {
      retryInFlight.current = null;
    });
  }, [isBlockingLoad, isPageDataFetching, recheckLocalSource, refetchPageData]);

  const stallPhase = useLoadingStall(
    isBlockingLoad,
    SESSIONS_LIST_STALL_THRESHOLDS,
    retryToken
  );

  return {
    handleClearFilters,
    handleClearFiltersAndReload,
    handleRetry,
    stallPhase,
  };
}

type PendingReset = { commits: number; resolve: () => void; sawFetch: boolean };

export type SessionsListRecovery = {
  handleClearFilters: () => void;
  handleClearFiltersAndReload: () => Promise<void>;
  handleRetry: () => Promise<unknown>;
  stallPhase: LoadingStallPhase;
};
