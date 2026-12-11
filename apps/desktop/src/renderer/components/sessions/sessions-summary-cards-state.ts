import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { useEffect, useRef, useState } from "react";
import { isBootImportDegraded } from "../../hooks/ingest-progress-terminal";
import {
  type IngestProgress,
  useIngestProgress,
} from "../../hooks/use-ingest-progress";
import {
  describeQuarantinedSources,
  resolveQuarantinedStageCounts,
} from "../import-progress-display";

export type SessionsDisplayState = "starting" | "ready" | "unavailable";

export function resolveSummaryCardsErrored({
  displayState,
  metricReadErrored,
  hasSummaryUsage,
}: {
  displayState: SessionsDisplayState;
  metricReadErrored: boolean;
  hasSummaryUsage: boolean;
}): boolean {
  if (displayState === "unavailable") {
    return true;
  }
  return metricReadErrored && !hasSummaryUsage;
}

export function resolveLocalSummaryCardsProps({
  isCloudMode,
  canFetchAuxiliaryData,
  localUsageData,
  localUsageIsError,
  ingestProgress,
}: {
  isCloudMode: boolean;
  canFetchAuxiliaryData: boolean;
  localUsageData: AgentSessionUsageSummary | undefined;
  localUsageIsError: boolean;
  ingestProgress: IngestProgress | null;
}): {
  localUsage: AgentSessionUsageSummary | undefined;
  isLocalError: boolean;
  alwaysAvailableLoading: boolean;
  importInProgress: boolean;
  couldNotImportLabel: string | null;
} {
  if (!isCloudMode) {
    return {
      localUsage: undefined,
      isLocalError: false,
      alwaysAvailableLoading: false,
      importInProgress: false,
      couldNotImportLabel: describeQuarantinedSources(
        resolveQuarantinedStageCounts(ingestProgress),
        "transcript"
      ),
    };
  }
  const isLocalError = localUsageIsError && localUsageData === undefined;
  const importInProgress = isLocalImportInProgress(ingestProgress);
  const localReadPending =
    canFetchAuxiliaryData && localUsageData === undefined;
  return {
    localUsage: localUsageData,
    isLocalError,
    alwaysAvailableLoading:
      !isLocalError && (importInProgress || localReadPending),
    importInProgress: !isLocalError && importInProgress,
    couldNotImportLabel: describeQuarantinedSources(
      resolveQuarantinedStageCounts(ingestProgress),
      "transcript"
    ),
  };
}

export function isLocalImportInProgress(
  ingest: IngestProgress | null
): boolean {
  if (ingest === null || isBootImportDegraded(ingest)) {
    return false;
  }
  const importing = ingest.total > 0 && ingest.processed < ingest.total;
  return importing || (ingest.preparing && ingest.total === 0);
}

export function useSessionsImportProgress(
  enabled: boolean
): IngestProgress | null {
  const [importComplete, setImportComplete] = useState(false);
  const lastProgressRef = useRef<IngestProgress | null>(null);
  const pollEnabled = enabled && !importComplete;
  const polled = useIngestProgress(pollEnabled);

  useEffect(() => {
    if (!enabled) {
      setImportComplete(false);
      lastProgressRef.current = null;
      return;
    }
    if (polled === null) {
      return;
    }
    lastProgressRef.current = polled;
    if (isImportSettled(polled)) {
      setImportComplete(true);
    }
  }, [enabled, polled]);

  return pollEnabled ? polled : lastProgressRef.current;
}

export function isImportSettled(ingest: IngestProgress): boolean {
  return ingest.complete || isBootImportDegraded(ingest);
}

export function deriveSessionsAvailability({
  displayState,
  isListError,
  isListErrorTransient,
  isListErrorTransientSource,
  isListLoadingError,
  isListLoading,
}: {
  displayState: SessionsDisplayState;
  isListError: boolean;
  isListErrorTransient?: boolean;
  isListLoadingError: boolean;
  isListErrorTransientSource?: boolean;
  isListLoading: boolean;
}): { isUnavailable: boolean; isSyncing: boolean; isTableLoading: boolean } {
  const sourceUnavailable = displayState === "unavailable";
  const listErrorTransient = isListError && isListErrorTransient === true;
  return {
    isUnavailable:
      sourceUnavailable ||
      isListLoadingError ||
      (isListError && isListErrorTransientSource === true),
    isSyncing: (sourceUnavailable && !isListError) || listErrorTransient,
    isTableLoading: displayState === "starting" || isListLoading,
  };
}
