"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import {
  resolveCanonicalMergedLocPerDollarLabel,
  resolveMergedLocPerDollarDetail,
  resolveMergedLocPerDollarHow,
  resolveMergedLocPerDollarWhat,
} from "@repo/api/src/types/merged-loc-per-dollar-basis";
import { resolveLocPerDollar } from "@repo/api/src/utils/loc-per-dollar";
import { resolveSessionsListPerDollar } from "@repo/app/agents/lib/sessions-list-per-dollar";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { KPI_NOT_COMPUTED_REASON } from "@repo/app/insights/lib/kpi-no-comparison-copy";
import {
  partialStripCardClass,
  SummaryCardRow,
} from "@repo/app/shared/components/summary-card-row";
import { useMetricCardHideUnavailable } from "@repo/app/shared/feature-flags/use-metric-card-hide-unavailable";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import {
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
} from "@repo/app/shared/lib/matching-total";
import { hiddenMetricCardIds } from "@repo/app/shared/lib/metric-card-hide-policy";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import type { SessionSummaryDeltas } from "../../lib/session-summary-deltas";
import { PRS_SHIPPED_CARD_DETAIL } from "../../lib/sessions-summary-card-details";
import {
  AlwaysAvailableCards,
  resolveAlwaysAvailableCardsLoading,
  resolveAlwaysAvailableSource,
} from "./sessions-always-available-cards";
import {
  DeliveryMetricCard,
  resolveDeliveryDeltaPlaceholder,
} from "./sessions-delivery-metric-card";
import { PRS_SHIPPED_METRIC_CARD_LABEL } from "./sessions-summary-card-labels";
import {
  areAllSummaryCardsHidden,
  isSummaryCardVisible,
  SESSIONS_SUMMARY_CARD_IDS,
  SessionsSummaryCardId,
} from "./sessions-summary-card-visibility";
import { SessionsSummaryCardsLoading } from "./sessions-summary-cards-loading";
import {
  deliveryComparableDeltas,
  deltaSlotProps,
} from "./sessions-summary-delta-slots";

const LOADING_DETAIL = "Loading…";

export function SessionsSummaryCards({
  className,
  cardClassName,
  usage,
  localUsage,
  isLoading,
  alwaysAvailableLoading = false,
  transientRecovering = false,
  importInProgress = false,
  couldNotImportLabel = null,
  isError = false,
  isLocalError = false,
  wrapBelow = false,
  authenticated = true,
  githubConnected,
  githubConnect,
  costUnknownActive = false,
  deltas,
  hiddenCardIds,
  matchingTotal = MATCHING_TOTAL_UNAVAILABLE,
}: {
  matchingTotal?: MatchingTotal;
  className?: string;
  hiddenCardIds?: ReadonlySet<string>;
  cardClassName?: string;
  usage: AgentSessionUsageSummary | undefined;
  localUsage?: AgentSessionUsageSummary | undefined;
  isLoading: boolean;
  alwaysAvailableLoading?: boolean;
  transientRecovering?: boolean;
  importInProgress?: boolean;
  couldNotImportLabel?: string | null;
  isError?: boolean;
  isLocalError?: boolean;
  wrapBelow?: boolean;
  authenticated?: boolean;
  githubConnected?: boolean;
  githubConnect?: GitHubConnectTarget;
  costUnknownActive?: boolean;
  deltas?: SessionSummaryDeltas;
}) {
  const resolveRatioLabel = resolveCanonicalMergedLocPerDollarLabel;
  const deliveryDeltaTreatment = useMetricDeltaTreatment();
  const hideUnavailableMetricCards = useMetricCardHideUnavailable();
  const anyCardHidden = SESSIONS_SUMMARY_CARD_IDS.some((id) =>
    hiddenCardIds?.has(id)
  );
  const resolvedCardClassName = partialStripCardClass({
    anyCardHidden,
    cardClassName,
    wrapBelow,
  });

  if (areAllSummaryCardsHidden(hiddenCardIds)) {
    return null;
  }

  if (isLoading) {
    return (
      <SessionsSummaryCardsLoading
        cardClassName={resolvedCardClassName}
        className={className}
        hiddenCardIds={hiddenCardIds}
        loadingDetail={LOADING_DETAIL}
        locPerDollarLabel={resolveRatioLabel(undefined)}
        reservesDeltaSlot={deltas !== undefined}
        wrapBelow={wrapBelow}
      />
    );
  }

  const deliverySignedOut = !(authenticated || isError);
  const deliveryGitHubDisconnected =
    !(deliverySignedOut || isError) && githubConnected === false;
  const alwaysAvailableCardsLoading = resolveAlwaysAvailableCardsLoading({
    alwaysAvailableLoading,
    transientRecovering,
    isError,
    isLocalError,
    usage,
    honestLoadingEnabled: true,
  });

  const deliveryDeltas = deliveryComparableDeltas(deltas);
  const alwaysAvailableSource = resolveAlwaysAvailableSource({
    alwaysAvailableLoading,
    isError,
    isLocalError,
    localUsage,
    usage,
  });
  const locPerDollarValue = resolveLocPerDollar(
    usage?.mergedLocPerDollar,
    usage?.mergedKlocPerDollar
  );
  const perDollar = resolveSessionsListPerDollar(usage, {
    locValue: locPerDollarValue,
    locCopy: {
      label: resolveRatioLabel(usage?.mergedLocPerDollarBasis),
      detail: resolveMergedLocPerDollarDetail(usage?.mergedLocPerDollarBasis),
      what: resolveMergedLocPerDollarWhat(usage?.mergedLocPerDollarBasis),
      how: resolveMergedLocPerDollarHow(usage?.mergedLocPerDollarBasis),
    },
  });
  const gateHiddenCardIds = hiddenMetricCardIds({
    cards: [
      {
        id: SessionsSummaryCardId.Cost,
        notComputable:
          alwaysAvailableSource.alwaysAvailableUsage?.totalEstimatedCost ==
          null,
      },
      {
        id: SessionsSummaryCardId.PrsShipped,
        notComputable: usage?.mergedPrCount == null,
      },
      {
        id: SessionsSummaryCardId.LocPerDollar,
        notComputable: perDollar.value == null,
      },
    ].filter((card) => isSummaryCardVisible(card.id, hiddenCardIds)),
    enabled: hideUnavailableMetricCards,
  });
  const settledHiddenCardIds: ReadonlySet<string> = new Set([
    ...(hiddenCardIds ?? []),
    ...gateHiddenCardIds,
  ]);
  const settledCardClassName = partialStripCardClass({
    anyCardHidden: SESSIONS_SUMMARY_CARD_IDS.some((id) =>
      settledHiddenCardIds.has(id)
    ),
    cardClassName,
    wrapBelow,
  });
  const row = (
    <SummaryCardRow
      busy={alwaysAvailableCardsLoading}
      className={className}
      density={CardDensity.Compact}
      wrapBelow={wrapBelow}
    >
      <AlwaysAvailableCards
        alwaysAvailableLoading={alwaysAvailableLoading}
        cardClassName={settledCardClassName}
        costUnknownActive={costUnknownActive}
        couldNotImportLabel={couldNotImportLabel}
        deltas={deltas}
        hiddenCardIds={settledHiddenCardIds}
        hideSettledEmptyCost={gateHiddenCardIds.has(SessionsSummaryCardId.Cost)}
        importInProgress={importInProgress}
        isError={isError}
        isLocalError={isLocalError}
        localUsage={localUsage}
        matchingTotal={matchingTotal}
        transientRecovering={transientRecovering}
        usage={usage}
      />
      {isSummaryCardVisible(
        SessionsSummaryCardId.PrsShipped,
        settledHiddenCardIds
      ) ? (
        <DeliveryMetricCard
          availableDetail={PRS_SHIPPED_CARD_DETAIL}
          cardClassName={settledCardClassName}
          deltaPlaceholder={resolveDeliveryDeltaPlaceholder(
            deliveryDeltas,
            undefined,
            true
          )}
          deltaProps={deltaSlotProps(
            deliveryDeltas,
            "prsShipped",
            deliveryDeltaTreatment
          )}
          deltaTreatment={deliveryDeltaTreatment}
          formatValue={formatNumber}
          githubConnect={githubConnect}
          githubDisconnected={deliveryGitHubDisconnected}
          info={{
            what: "Pull requests merged from the matched sessions.",
            how: "Count of merged PRs linked to sessions in range.",
          }}
          isError={isError}
          label={PRS_SHIPPED_METRIC_CARD_LABEL}
          signedOut={deliverySignedOut}
          value={usage?.mergedPrCount}
        />
      ) : null}
      {isSummaryCardVisible(
        SessionsSummaryCardId.LocPerDollar,
        settledHiddenCardIds
      ) ? (
        <DeliveryMetricCard
          availableDetail={perDollar.detail}
          cardClassName={settledCardClassName}
          deltaPlaceholder={resolveDeliveryDeltaPlaceholder(
            deliveryDeltas,
            KPI_NOT_COMPUTED_REASON,
            true
          )}
          deltaTreatment={deliveryDeltaTreatment}
          formatValue={perDollar.format}
          githubConnect={githubConnect}
          githubDisconnected={deliveryGitHubDisconnected}
          info={{
            what: perDollar.info.what,
            how: perDollar.info.how,
          }}
          isError={isError}
          label={perDollar.label}
          signedOut={deliverySignedOut}
          value={perDollar.value}
        />
      ) : null}
    </SummaryCardRow>
  );

  return row;
}

/**
 * The three always-available cards — Sessions, Total Tokens, Cost — extracted so
 * the source-resolution + FEA-4128 loading branch stay out of the main
 * component's complexity budget.
 *
 * ISS-4429: cloud-primary, local-fallback-only, so these cards aggregate the SAME
 * population the table shows and never read `0` while the table has cloud rows. The
 * canonical rationale (and the exact cloud-failure condition) lives on
 * `isCloudReadFailed` and `resolveAlwaysAvailableCardsLoading` below; the module
 * header covers the honest-caption and skeleton-scoping contract. Web and local
 * mode pass no local signal, so this resolves to the single `usage`/`isError` path
 * byte-for-byte.
 */
