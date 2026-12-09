import type { DashboardDateRange } from "@repo/app/insights/lib/dashboard-range";
import { dashboardRangeHidesSessions } from "@repo/app/insights/lib/dashboard-range-hides-sessions";
import { useEffect, useRef, useState } from "react";
import {
  LOCAL_SESSION_SOURCE_STATUSES,
  type LocalSessionSourceStatus,
} from "../../../shared/local-session-source-status";
import { isBootImportSettled } from "../../hooks/ingest-progress-terminal";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import {
  isLocalImportInProgress,
  useSessionsImportProgress,
} from "../sessions/sessions-summary-cards-state";
import {
  useLocalSessionSourceStatus,
  useSessionsReadGate,
} from "../sessions/sessions-view-source-status";

export type DashboardStateInput = {
  analyticsLoaded: boolean;
  analyticsError: boolean;
  sessionsError: boolean;
  sessionSourceUnavailable: boolean;
  retrying: boolean;
  sessionImportActive: boolean;
  sessionsCountFresh: boolean;
  sessionsTotal: number;
  dateRange: DashboardDateRange;
  windowSessionCount: number | null;
  viewerHasSessions: boolean | null;
  /**
   * ISS-15114: `useSyncOffHidesLocalSessions`. `null` holds the page in loading
   * so the generic range empty cannot flash before the sync-off answer lands.
   */
  syncOffHidesLocalSessions: boolean | null;
};

export type DashboardState = {
  loading: boolean;
  showError: boolean;
  empty: boolean;
  hasData: boolean;
  sessionsFailed: boolean;
  sessionsCountKnown: boolean;
  analyzing: boolean;
  sessionImportPending: boolean;
  content: DesktopDashboardContent;
};

export function resolveDashboardState(
  input: DashboardStateInput
): DashboardState {
  const hasData = input.sessionsTotal > 0;
  const sessionsFailed = input.sessionsError || input.sessionSourceUnavailable;
  const sessionImportPending = input.sessionImportActive && !sessionsFailed;
  const rangeMayHide =
    hasData &&
    !sessionImportPending &&
    dashboardRangeHidesSessions({
      dateRange: input.dateRange,
      windowSessionCount: input.windowSessionCount,
      hasSessionsOutsideWindow: true,
    });
  const viewerHistoryPending = rangeMayHide && input.viewerHasSessions === null;
  const sessionsCountKnown = hasData || input.sessionsCountFresh;
  const analyticsPending = !(input.analyticsLoaded || input.analyticsError);
  const sessionsUnknown = !(sessionsFailed || sessionsCountKnown);
  const analyzing = sessionsUnknown || sessionImportPending;
  const importHoldsLoading = sessionImportPending && !hasData;
  const loading =
    input.retrying ||
    (analyticsPending && !hasData) ||
    (!input.analyticsError &&
      (viewerHistoryPending ||
        input.syncOffHidesLocalSessions === null ||
        sessionsUnknown ||
        importHoldsLoading));
  const showError = !loading && input.analyticsError;
  const empty = !(loading || input.analyticsError || sessionsFailed || hasData);
  const rangeHidden =
    !(loading || showError) && rangeMayHide && input.viewerHasSessions === true;
  const syncOff =
    !(loading || showError || sessionsFailed) &&
    input.syncOffHidesLocalSessions === true;
  return {
    loading,
    showError,
    empty,
    hasData,
    sessionsFailed,
    sessionsCountKnown,
    analyzing,
    sessionImportPending,
    content: resolveDashboardContent({
      loading,
      showError,
      empty,
      rangeHidden,
      syncOff,
    }),
  };
}

export type DashboardSessionSource = {
  ready: boolean;
  importInProgress: boolean;
  unavailable: boolean;
  /**
   * The local store's own probe, in every mode. ISS-15114 counts local rows in
   * Cloud mode, where `ready` above is true without the store having opened.
   */
  localStatus: LocalSessionSourceStatus;
};

export function useDashboardSessionSource(): DashboardSessionSource {
  const { status } = useLocalSessionSourceStatus();
  const canReadLocalSessions = status === LOCAL_SESSION_SOURCE_STATUSES.ready;
  const isCloudMode = useDesktopAppCoreMode() === DesktopAppCoreMode.Cloud;
  const ingestProgress = useSessionsImportProgress(
    isCloudMode ||
      canReadLocalSessions ||
      status === LOCAL_SESSION_SOURCE_STATUSES.starting
  );
  const ready = useSessionsReadGate({
    isCloudMode,
    canReadLocalSessions,
    ingestSettled: isBootImportSettled(ingestProgress),
  });
  return {
    ready,
    importInProgress: !isCloudMode && isLocalImportInProgress(ingestProgress),
    unavailable:
      !(isCloudMode || ready) &&
      status === LOCAL_SESSION_SOURCE_STATUSES.unavailable,
    localStatus: status,
  };
}

export function useSessionsCountFresh({
  sessionSourceReady,
  sessionsDataLoaded,
  dataUpdatedAt,
}: {
  sessionSourceReady: boolean;
  sessionsDataLoaded: boolean;
  dataUpdatedAt: number | undefined;
}): boolean {
  const [readyBaseline, setReadyBaseline] = useState<number | null>(null);
  useEffect(() => {
    if (sessionSourceReady && readyBaseline === null) {
      setReadyBaseline(dataUpdatedAt ?? 0);
    }
  }, [sessionSourceReady, dataUpdatedAt, readyBaseline]);
  return (
    sessionsDataLoaded &&
    readyBaseline !== null &&
    (dataUpdatedAt ?? 0) > readyBaseline
  );
}

export function useBackfillSettleDetection({
  sessionsTotal,
  isLoading,
  dataUpdatedAt,
  sessionSourceReady,
  settled,
  setSettled,
}: {
  sessionsTotal: number;
  isLoading: boolean;
  dataUpdatedAt: number | undefined;
  sessionSourceReady: boolean;
  settled: boolean;
  setSettled: (v: boolean) => void;
}) {
  const lastTotalRef = useRef<number | null>(null);
  const stableHitsRef = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataUpdatedAt is the intended trigger — it advances on every poll even when the total is unchanged, which is how we count consecutive no-growth polls.
  useEffect(() => {
    if (isLoading || settled) {
      return;
    }
    if (!(sessionSourceReady || sessionsTotal > 0)) {
      return;
    }
    if (lastTotalRef.current === sessionsTotal) {
      stableHitsRef.current += 1;
    } else {
      stableHitsRef.current = 0;
      lastTotalRef.current = sessionsTotal;
    }
    if (stableHitsRef.current >= 2) {
      setSettled(true);
    }
  }, [
    sessionsTotal,
    isLoading,
    dataUpdatedAt,
    sessionSourceReady,
    settled,
    setSettled,
  ]);
}

export const DesktopDashboardContent = {
  Loading: "loading",
  Error: "error",
  Empty: "empty",
  RangeHidden: "range-hidden",
  /**
   * ISS-15114: the cloud shows none of the reader's sessions for the range
   * because this device's sync is Off, while this Mac holds some. Outranks
   * `Empty` and `RangeHidden`: both would misstate why the range is empty.
   */
  SyncOff: "sync-off",
  Ready: "ready",
} as const;
export type DesktopDashboardContent =
  (typeof DesktopDashboardContent)[keyof typeof DesktopDashboardContent];

function resolveDashboardContent({
  loading,
  showError,
  empty,
  rangeHidden,
  syncOff,
}: Pick<DashboardState, "loading" | "showError" | "empty"> & {
  rangeHidden: boolean;
  syncOff: boolean;
}): DesktopDashboardContent {
  if (loading) {
    return DesktopDashboardContent.Loading;
  }
  if (showError) {
    return DesktopDashboardContent.Error;
  }
  if (syncOff) {
    return DesktopDashboardContent.SyncOff;
  }
  if (empty) {
    return DesktopDashboardContent.Empty;
  }
  if (rangeHidden) {
    return DesktopDashboardContent.RangeHidden;
  }
  return DesktopDashboardContent.Ready;
}
