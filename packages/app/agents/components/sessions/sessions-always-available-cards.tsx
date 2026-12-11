"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { resolveSessionTokenTotal } from "@repo/api/src/utils/session-token-total";
import { MatchingTotalCard } from "@repo/app/shared/components/matching-total-card";
import { SessionCostCard } from "@repo/app/shared/components/session-cost-card";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import {
  formatTokenCount,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import {
  isExactCount,
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import {
  resolveSessionCostAggregate,
  type SessionCost,
} from "@repo/app/shared/lib/session-cost";
import { ESTIMATED_SESSION_COST_LABEL } from "@repo/app/shared/lib/session-cost-labels";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { SessionSummaryDeltas } from "../../lib/session-summary-deltas";
import { TOKENS_CARD_DETAIL } from "../../lib/sessions-summary-card-details";
import { resolveCostBreakdownLanes } from "./cost-breakdown-lanes";
import {
  type CostCardPresentation,
  resolveCostCardPresentation,
  resolveCostTileSlots,
} from "./cost-card-presentation";
import { CostMetricCard } from "./cost-metric-card";
import { SESSIONS_METRIC_CARD_LABEL } from "./sessions-summary-card-labels";
import {
  isSummaryCardVisible,
  SessionsSummaryCardId,
} from "./sessions-summary-card-visibility";
import {
  costDeltaKey,
  deltaSlotProps,
  honestSummaryDeltaPlaceholder,
  resolveComparableDeltas,
} from "./sessions-summary-delta-slots";
import { useSessionsSummaryCardLabels } from "./use-sessions-summary-card-labels";

const IMPORTING_HISTORY_DETAIL = "Importing your history";

export const LOADING_DETAIL = LIST_SUMMARY_LOADING_DETAIL;

const LOCAL_FALLBACK_DETAIL = "From local history";

export function AlwaysAvailableCards({
  usage,
  localUsage,
  isError,
  isLocalError,
  alwaysAvailableLoading,
  transientRecovering,
  importInProgress,
  couldNotImportLabel,
  cardClassName,
  costUnknownActive,
  deltas,
  hiddenCardIds,
  hideSettledEmptyCost,
  matchingTotal,
}: {
  matchingTotal: MatchingTotal;
  usage: AgentSessionUsageSummary | undefined;
  localUsage: AgentSessionUsageSummary | undefined;
  hiddenCardIds: ReadonlySet<string> | undefined;

  hideSettledEmptyCost: boolean;
  isError: boolean;
  isLocalError: boolean;
  alwaysAvailableLoading: boolean;
  transientRecovering: boolean;
  importInProgress: boolean;
  couldNotImportLabel: string | null;
  cardClassName: string;

  costUnknownActive: boolean;

  deltas: SessionSummaryDeltas | undefined;
}) {
  const tokensLabel =
    useSessionsSummaryCardLabels()[SessionsSummaryCardId.Tokens];

  const {
    alwaysAvailableError,
    alwaysAvailableUsage,
    onLocalFallbackPath,
    useLocalFallback,
  } = resolveAlwaysAvailableSource({
    alwaysAvailableLoading,
    isError,
    isLocalError,
    localUsage,
    usage,
  });
  const costPresentation = resolveCostCardPresentation(alwaysAvailableUsage);

  const cardsLoading = resolveAlwaysAvailableCardsLoading({
    alwaysAvailableLoading,
    transientRecovering,
    isError,
    isLocalError,
    usage,
    honestLoadingEnabled: true,
  });

  const showingLocalFallback = useLocalFallback && !cardsLoading;

  const loadingDetail = importInProgress
    ? IMPORTING_HISTORY_DETAIL
    : LOADING_DETAIL;

  const totalTokens = resolveSessionTokenTotal({
    input: alwaysAvailableUsage?.totalInputTokens,
    output: alwaysAvailableUsage?.totalOutputTokens,
    cacheRead: alwaysAvailableUsage?.totalCacheReadTokens,
    cacheWrite: alwaysAvailableUsage?.totalCacheWriteTokens,
  });

  const comparableDeltas = resolveComparableDeltas(deltas, {
    cardsLoading,
    errored: alwaysAvailableError,
    showingLocalFallback,
  });
  const costSlots = resolveCostTileSlots({
    cardsLoading,
    costPresentation,
    costUnknownActive,
    errored: alwaysAvailableError,
    loadingDetail,
    localFallbackDetail: LOCAL_FALLBACK_DETAIL,
    showingLocalFallback,
    usage: alwaysAvailableUsage,
  });

  const costLanes = resolveCostBreakdownLanes(
    costPresentation,
    alwaysAvailableUsage,
    costSlots.dashed
  );

  const deltaTreatment = useMetricDeltaTreatment();

  const sessionsTotal = resolveSessionsCardTotal({
    cardsLoading,
    isLocalError,
    localUsage,
    matchingTotal,
    onLocalFallbackPath,
  });

  const sessionsTotalStated =
    sessionsTotal.total.phase === MatchingTotalPhase.Exact &&
    !sessionsTotal.fromLocal;
  const sessionsDeltaProps = deltaSlotProps(
    sessionsTotalStated ? comparableDeltas : undefined,
    "sessions",
    deltaTreatment
  );

  const tokensDashed = alwaysAvailableError || totalTokens === null;

  const tokensDeltaProps = deltaSlotProps(
    tokensDashed ? undefined : comparableDeltas,
    "tokens",
    deltaTreatment
  );

  const costDeltaProps = deltaSlotProps(
    costSlots.dashed ? undefined : comparableDeltas,
    costDeltaKey(costPresentation),
    deltaTreatment
  );

  const deltaPlaceholder = honestSummaryDeltaPlaceholder(comparableDeltas);

  const tokensDeltaPlaceholder = tokensDashed ? undefined : deltaPlaceholder;
  const sessionsDeltaPlaceholder = sessionsTotalStated
    ? deltaPlaceholder
    : undefined;
  const tokensValue = tokensDashed ? null : formatTokenCount(totalTokens);

  const costDeltaPlaceholder = costSlots.dashed ? undefined : deltaPlaceholder;

  // ISS-14615: the in-window spend is a cloud ledger read. The local fold never
  // carries it, so the fallback path is unavailable at once rather than
  // shimmering until a source that cannot answer settles.
  const estimatedSessionCost = resolveSessionCostAggregate({
    aggregate: alwaysAvailableUsage?.inWindowEstimatedCost,
    failed: alwaysAvailableError || onLocalFallbackPath,
    pending: cardsLoading,
  });
  return renderAlwaysAvailableCards({
    estimatedSessionCost,
    cardClassName,
    cardsLoading,
    costDeltaPlaceholder,
    costDeltaProps,
    costLanes,
    costPresentation,
    costSlots,
    couldNotImportLabel,
    hiddenCardIds,
    hideSettledEmptyCost,
    loadingDetail,
    sessionsDeltaPlaceholder,
    sessionsDeltaProps,
    sessionsTotal,
    showingLocalFallback,
    tokensDashed,
    tokensDeltaPlaceholder,
    tokensDeltaProps,
    tokensLabel,
    tokensValue,
  });
}

function renderAlwaysAvailableCards({
  estimatedSessionCost,
  cardClassName,
  cardsLoading,
  costDeltaPlaceholder,
  costDeltaProps,
  costLanes,
  costPresentation,
  costSlots,
  couldNotImportLabel,
  hiddenCardIds,
  hideSettledEmptyCost,
  loadingDetail,
  sessionsDeltaPlaceholder,
  sessionsDeltaProps,
  sessionsTotal,
  showingLocalFallback,
  tokensDashed,
  tokensDeltaPlaceholder,
  tokensDeltaProps,
  tokensLabel,
  tokensValue,
}: AlwaysAvailableCardRenderInput) {
  return (
    <>
      {isSummaryCardVisible(SessionsSummaryCardId.Sessions, hiddenCardIds) ? (
        <MatchingTotalCard
          className={cardClassName}
          detail={resolveSessionsCardDetail({
            couldNotImportLabel,
            loadingDetail,
            matchingTotal: sessionsTotal.total,
            showingLocalFallback:
              showingLocalFallback || sessionsTotal.fromLocal,
          })}
          info={{
            what: "Agent sessions matching the current filters and time range.",
            how: "Count of session records in the active filter set.",
          }}
          {...sessionsDeltaProps}
          deltaPlaceholder={sessionsDeltaPlaceholder}
          label={SESSIONS_METRIC_CARD_LABEL}
          matchingTotal={sessionsTotal.total}
        />
      ) : null}
      {isSummaryCardVisible(SessionsSummaryCardId.Tokens, hiddenCardIds) ? (
        <MetricCard
          className={cardClassName}
          detail={resolveTokensCardDetail({
            dashed: tokensDashed,
            loading: cardsLoading,
            loadingDetail,
            showingLocalFallback,
          })}
          info={{
            what: "Total tokens across the matched sessions, including cache reads and writes.",
            how: "Sum of per-session input, output, cache-read and cache-write token counts in range.",
          }}
          {...tokensDeltaProps}
          deltaPlaceholder={tokensDeltaPlaceholder}
          label={tokensLabel}
          loading={cardsLoading}
          value={tokensValue}
          valueUnavailableLabel={KPI_NO_VALUE}
        />
      ) : null}
      {isSummaryCardVisible(SessionsSummaryCardId.Cost, hiddenCardIds) &&
      !hideSettledEmptyCost ? (
        <CostMetricCard
          className={cardClassName}
          cost={costSlots.cost}
          detail={costSlots.detail}
          info={costPresentation.info}
          lanes={costLanes}
          {...costDeltaProps}
          deltaPlaceholder={costDeltaPlaceholder}
          label={costPresentation.label}
          loading={cardsLoading}
        />
      ) : null}
      {isSummaryCardVisible(
        SessionsSummaryCardId.EstimatedSessionCost,
        hiddenCardIds
      ) ? (
        <SessionCostCard
          className={cardClassName}
          label={ESTIMATED_SESSION_COST_LABEL}
          sessionCost={estimatedSessionCost}
        />
      ) : null}
    </>
  );
}

type AlwaysAvailableCardRenderInput = {
  estimatedSessionCost: SessionCost;
  cardClassName: string;
  cardsLoading: boolean;
  costDeltaPlaceholder: ReactNode;
  costDeltaProps: ReturnType<typeof deltaSlotProps>;
  costLanes: ReturnType<typeof resolveCostBreakdownLanes>;
  costPresentation: CostCardPresentation;
  costSlots: ReturnType<typeof resolveCostTileSlots>;
  couldNotImportLabel: string | null;
  hiddenCardIds: ReadonlySet<string> | undefined;
  hideSettledEmptyCost: boolean;
  loadingDetail: string;
  sessionsDeltaPlaceholder: ReactNode;
  sessionsDeltaProps: ReturnType<typeof deltaSlotProps>;
  sessionsTotal: SessionsCardTotal;
  showingLocalFallback: boolean;
  tokensDashed: boolean;
  tokensDeltaPlaceholder: ReactNode;
  tokensDeltaProps: ReturnType<typeof deltaSlotProps>;
  tokensLabel: string;
  tokensValue: string | null;
};

const TOKENS_UNAVAILABLE_DETAIL = "token counts unavailable for this range";

function resolveAlwaysAvailableDetail(
  loading: boolean,
  loadingDetail: string,
  showingLocalFallback: boolean,
  scopeDetail: string
): string {
  if (loading) {
    return loadingDetail;
  }
  if (showingLocalFallback) {
    return LOCAL_FALLBACK_DETAIL;
  }
  return scopeDetail;
}

function resolveTokensCardDetail({
  dashed,
  loading,
  loadingDetail,
  showingLocalFallback,
}: {
  dashed: boolean;
  loading: boolean;
  loadingDetail: string;
  showingLocalFallback: boolean;
}): string {
  if (dashed && !(loading || showingLocalFallback)) {
    return TOKENS_UNAVAILABLE_DETAIL;
  }
  return resolveAlwaysAvailableDetail(
    loading,
    loadingDetail,
    showingLocalFallback,
    TOKENS_CARD_DETAIL
  );
}

function resolveSessionsCardDetail({
  couldNotImportLabel,
  loadingDetail,
  matchingTotal,
  showingLocalFallback,
}: {
  couldNotImportLabel: string | null;
  loadingDetail: string;
  matchingTotal: MatchingTotal;
  showingLocalFallback: boolean;
}): ReactNode {
  if (matchingTotal.phase === MatchingTotalPhase.Pending) {
    return loadingDetail;
  }
  if (showingLocalFallback) {
    return LOCAL_FALLBACK_DETAIL;
  }
  if (
    !couldNotImportLabel ||
    matchingTotal.phase !== MatchingTotalPhase.Exact
  ) {
    return;
  }

  const label = couldNotImportLabel;
  return (
    <span className="flex items-center gap-1.5">
      <TriangleAlertIcon
        aria-hidden
        className="size-3.5 shrink-0 text-warning-foreground"
      />
      {label}
    </span>
  );
}

function isCloudReadFailed(
  isError: boolean,
  usage: AgentSessionUsageSummary | undefined
): boolean {
  return isError && usage === undefined;
}

export function resolveAlwaysAvailableCardsLoading({
  alwaysAvailableLoading,
  transientRecovering,
  isError,
  isLocalError,
  usage,
  honestLoadingEnabled,
}: {
  alwaysAvailableLoading: boolean;
  transientRecovering: boolean;
  isError: boolean;
  isLocalError: boolean;
  usage: AgentSessionUsageSummary | undefined;
  honestLoadingEnabled: boolean;
}): boolean {
  const localErrorIsReported =
    !honestLoadingEnabled || isCloudReadFailed(isError, usage);
  if (isLocalError && localErrorIsReported) {
    return false;
  }
  if (transientRecovering) {
    return true;
  }

  if (honestLoadingEnabled && usage === undefined && !isError) {
    return true;
  }
  return alwaysAvailableLoading && isCloudReadFailed(isError, usage);
}

export function resolveAlwaysAvailableSource({
  alwaysAvailableLoading,
  isError,
  isLocalError,
  localUsage,
  usage,
}: {
  alwaysAvailableLoading: boolean;
  isError: boolean;
  isLocalError: boolean;
  localUsage: AgentSessionUsageSummary | undefined;
  usage: AgentSessionUsageSummary | undefined;
}): {
  alwaysAvailableError: boolean;
  alwaysAvailableUsage: AgentSessionUsageSummary | undefined;
  onLocalFallbackPath: boolean;
  useLocalFallback: boolean;
} {
  const localFallbackAvailable = localUsage !== undefined || isLocalError;
  const onCloudFailurePath = isCloudReadFailed(isError, usage);
  const useLocalFallback = localFallbackAvailable && onCloudFailurePath;
  const localFallbackPending = alwaysAvailableLoading && onCloudFailurePath;
  const onLocalFallbackPath = useLocalFallback || localFallbackPending;
  return {
    alwaysAvailableError: onLocalFallbackPath ? isLocalError : isError,
    alwaysAvailableUsage: onLocalFallbackPath ? localUsage : usage,
    onLocalFallbackPath,
    useLocalFallback,
  };
}

type SessionsCardTotal = { fromLocal: boolean; total: MatchingTotal };

function resolveSessionsCardTotal({
  cardsLoading,
  isLocalError,
  localUsage,
  matchingTotal,
  onLocalFallbackPath,
}: {
  cardsLoading: boolean;
  isLocalError: boolean;
  localUsage: AgentSessionUsageSummary | undefined;
  matchingTotal: MatchingTotal;
  onLocalFallbackPath: boolean;
}): SessionsCardTotal {
  if (matchingTotal.phase !== MatchingTotalPhase.Unavailable || isLocalError) {
    return { fromLocal: false, total: matchingTotal };
  }
  if (onLocalFallbackPath && cardsLoading) {
    return { fromLocal: false, total: MATCHING_TOTAL_PENDING };
  }
  const localTotal = localUsage?.totalSessions;
  if (!isExactCount(localTotal)) {
    return { fromLocal: false, total: MATCHING_TOTAL_UNAVAILABLE };
  }
  return {
    fromLocal: true,
    total: { phase: MatchingTotalPhase.Exact, total: localTotal },
  };
}
