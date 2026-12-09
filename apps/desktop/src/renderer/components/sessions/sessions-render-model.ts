import type {
  AgentSessionListItem,
  AgentSessionListResponse,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionRepositoryBreakdown } from "@repo/api/src/types/agent-session-usage-breakdown";
import {
  resolveSessionsListReadModel,
  SessionsListReadState,
  sessionsListReadModelFromState,
} from "@repo/app/agents/lib/sessions-list-read-state";
import type { SessionsDisplayState } from "./sessions-summary-cards-state";

export function buildSessionsRenderModel({
  canReadSessions,
  displayState,
  isListError = false,
  isListLoading = false,
  isListLoadingError = false,
  isPlaceholderData = false,
  isPaginationTotalKnown = true,
  isPopulationComplete = true,
  sessionsData,
  facetUsage,
  repositoryBreakdown,
}: {
  canReadSessions?: boolean;
  displayState: SessionsDisplayState;
  isListError?: boolean;
  isListLoading?: boolean;
  isListLoadingError?: boolean;
  isPlaceholderData?: boolean;
  isPaginationTotalKnown?: boolean;
  isPopulationComplete?: boolean;
  sessionsData: Pick<AgentSessionListResponse, "items" | "total"> | undefined;
  facetUsage: AgentSessionUsageSummary | undefined;
  repositoryBreakdown: AgentSessionRepositoryBreakdown[] | undefined;
}) {
  const sourceUnavailable = displayState === "unavailable";
  const sourceBlocksRows = displayState === "starting" || sourceUnavailable;
  const sessions = sourceBlocksRows ? [] : (sessionsData?.items ?? []);
  const resolvedReadModel = resolveSessionsListReadModel({
    canRead: canReadSessions ?? !sourceBlocksRows,
    hasData: sessionsData !== undefined && !sourceBlocksRows,
    isError: isListError,
    isLoading: isListLoading,
    isLoadingError: isListLoadingError,
    isPlaceholderData: !sourceBlocksRows && isPlaceholderData,
    isSyncing: displayState === "starting" || sourceUnavailable,
    knownTotal:
      sourceBlocksRows || !isPaginationTotalKnown
        ? undefined
        : sessionsData?.total,
    rowCount: sessions.length,
  });
  const readModel =
    !isPopulationComplete && sessionsData && !isPlaceholderData
      ? sessionsListReadModelFromState(
          SessionsListReadState.Partial,
          resolvedReadModel.totalRows
        )
      : resolvedReadModel;
  const total = readModel.totalRows ?? 0;

  if (sourceBlocksRows) {
    return {
      hasRenderableData: false,
      knownTotal: readModel.totalRows,
      readState: readModel.state,
      sessions: [] as AgentSessionListItem[],
      total,
      totalRowsKnown: readModel.hasKnownTotal,
      usage: undefined as AgentSessionUsageSummary | undefined,
    };
  }

  const usage = facetUsage
    ? {
        ...facetUsage,
        byRepository: needsAnalyticsRepositoryFallback(facetUsage)
          ? (repositoryBreakdown ?? facetUsage.byRepository)
          : facetUsage.byRepository,
      }
    : undefined;

  return {
    hasRenderableData: Boolean(sessionsData),
    knownTotal: readModel.totalRows,
    readState: readModel.state,
    sessions,
    total,
    totalRowsKnown: readModel.hasKnownTotal,
    usage,
  };
}

export function needsAnalyticsRepositoryFallback(
  facetUsage: AgentSessionUsageSummary | undefined
): boolean {
  return facetUsage !== undefined && facetUsage.byRepository.length === 0;
}

export function canFetchSessionsAuxiliaryData({
  canReadSessions,
  hasSessionsData,
  isFetching,
  isPlaceholderData,
}: {
  canReadSessions: boolean;
  hasSessionsData: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
}): boolean {
  if (!canReadSessions) {
    return false;
  }
  return hasSessionsData && !isFetching && !isPlaceholderData;
}
