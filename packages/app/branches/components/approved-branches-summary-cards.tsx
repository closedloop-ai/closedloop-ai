"use client";

import {
  type BranchListMetricBundle,
  type BranchListMetricValue,
  BranchMetricAvailability,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";

import { SUMMARY_COMPARISON_SHELL_SHIMMER } from "@repo/app/agents/components/sessions/sessions-summary-delta-slots";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  partialStripCardClass,
  SummaryCardRow,
} from "@repo/app/shared/components/summary-card-row";
import { SummaryMetricsLoadingRow } from "@repo/app/shared/components/summary-metrics-loading-row";
import { useMetricCardHideUnavailable } from "@repo/app/shared/feature-flags/use-metric-card-hide-unavailable";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import {
  MATCHING_TOTAL_CAPTION,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { hiddenMetricCardIds } from "@repo/app/shared/lib/metric-card-hide-policy";
import {
  SESSION_COST_UNAVAILABLE,
  type SessionCost,
} from "@repo/app/shared/lib/session-cost";
import { isSummaryMetricsLoading } from "@repo/app/shared/lib/summary-metrics-loading";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { resolveBranchesListPerDollar } from "../lib/branches-list-per-dollar";
import {
  BRANCHES_HEADLINE_CARD_ID,
  BRANCHES_HEADLINE_CARD_LABEL,
} from "../lib/branches-summary-card-ids";
import { isBranchesSummaryCardVisible } from "../lib/branches-summary-card-visibility";
import { useBranchMetricLabels } from "../lib/use-branch-metric-labels";
import {
  CanonicalMetricCard,
  type CardSpec,
} from "./approved-branch-metric-card";
import {
  BRANCHES_HEADLINE_INFO,
  BranchesHeadlineCard,
} from "./branches-headline-card";
import {
  BRANCHES_SESSION_COST_CARD_COUNT,
  BranchesSessionCostCards,
  branchesSessionCostLoadingCards,
} from "./branches-session-cost-cards";

const LOC_ARM_LABEL = { locLabel: "" };
const LOC_ARM = resolveBranchesListPerDollar(undefined, LOC_ARM_LABEL);

const MEDIAN_PR_SIZE_CARD: CardSpec = {
  id: BranchMetricId.MedianPrSize,
  select: (bundle) => bundle.medianPrSize,
  gitHubTruth: true,
  polarity: MetricPolarity.LowerIsBetter,
  caption: "lines changed",
  info: {
    what: "Median gross lines changed per distinct merged pull request.",
    how: "Uses additions + deletions and assigns each merged pull request to the selected period by mergedAt.",
  },
};

const MERGE_RATE_CARD: CardSpec = {
  id: BranchMetricId.MergeRate,
  select: (bundle) => bundle.mergeRatePct,
  gitHubTruth: true,
  polarity: MetricPolarity.HigherIsBetter,
  caption: "of decided PRs",
  info: {
    what: "Share of decided pull requests in the selected outcome window that merged.",
    how: "Merged outcomes use mergedAt; closed-unmerged outcomes use closedAt. Open and draft pull requests are excluded.",
  },
};

const CANONICAL_LOC_PER_DOLLAR_CARD: CardSpec = {
  id: BranchMetricId.CanonicalLocPerDollar,

  select: (bundle) =>
    bundle.canonicalLocPerDollar ?? bundle.pushedLocPerDollar ?? ABSENT_METRIC,

  gitHubTruth: true,
  polarity: MetricPolarity.HigherIsBetter,
  neverHidden: true,
  caption: LOC_ARM.caption,
  info: LOC_ARM.info,
};

const TOTAL_LOC_PUSHED_CARD: CardSpec = {
  id: BranchMetricId.TotalLocPushed,
  select: selectTotalLocPushed,
  polarity: MetricPolarity.HigherIsBetter,
  caption: "lines pushed in range",
  info: {
    what: "Gross lines pushed to origin across the matched branches, in the selected period.",
    how: "Additions plus deletions across pushes to origin, counted once per commit. Pushes without a merge are included; merged work with no recorded push is not.",
  },
};

export const BRANCHES_SUMMARY_CANONICAL_CARD_SPECS: readonly CardSpec[] = [
  MEDIAN_PR_SIZE_CARD,
  TOTAL_LOC_PUSHED_CARD,
  MERGE_RATE_CARD,
  CANONICAL_LOC_PER_DOLLAR_CARD,
];

export function ApprovedBranchesSummaryCards({
  metrics,
  isPending,
  isReloading = false,
  isError,
  className,
  cardClassName,
  wrapBelow = false,
  reservesPendingComparisonSlot,
  githubConnect,
  hiddenCardIds,
  matchingTotal = MATCHING_TOTAL_UNAVAILABLE,
  sessionCost = SESSION_COST_UNAVAILABLE,
}: {
  /**
   * ISS-14615: the Attributed session cost of the same filtered cohort, from
   * the analytics read. A mount that supplies none states no number.
   */
  sessionCost?: SessionCost;

  matchingTotal?: MatchingTotal;

  hiddenCardIds?: ReadonlySet<string>;

  githubConnect?: GitHubConnectTarget;
  metrics: BranchListMetricBundle | undefined;
  isPending: boolean;

  isReloading?: boolean;
  isError: boolean;
  className?: string;
  cardClassName: string;
  wrapBelow?: boolean;
  reservesPendingComparisonSlot?: boolean;
}) {
  const hideUnavailable = useMetricCardHideUnavailable();

  const branchMetricLabel = useBranchMetricLabels();

  const perDollar = resolveBranchesListPerDollar(metrics, {
    locLabel: branchMetricLabel(BranchMetricId.CanonicalLocPerDollar),
  });
  const cards = BRANCHES_SUMMARY_CANONICAL_CARD_SPECS.map((card) =>
    card.id === BranchMetricId.CanonicalLocPerDollar
      ? {
          ...card,
          caption: perDollar.caption,
          formatValue: perDollar.format,
          info: perDollar.info,
          label: perDollar.label,
          select: () => perDollar.value,
        }
      : card
  );

  const summaryLoading = isSummaryMetricsLoading({
    isPending,
    isServingPreviousScope: isReloading,
  });

  const shouldRenderHonestLoading = summaryLoading && !isError;
  const hidden = hiddenByGate({
    cards,
    enabled: hideUnavailable && !summaryLoading,
    headlineNotComputable:
      matchingTotal.phase === MatchingTotalPhase.Unavailable,
    isError,
    metrics,
  });
  const headlineShown = isBranchesSummaryCardVisible(
    BRANCHES_HEADLINE_CARD_ID,
    hiddenCardIds
  );
  const shownCards = cards.filter((card) =>
    isBranchesSummaryCardVisible(card.id, hiddenCardIds)
  );
  const costCardsShown = branchesSessionCostLoadingCards(hiddenCardIds).length;
  if (shownCards.length === 0 && !headlineShown && costCardsShown === 0) {
    return null;
  }
  const resolvedCardClassName = partialStripCardClass({
    anyCardHidden:
      hidden.size > 0 ||
      !headlineShown ||
      costCardsShown < BRANCHES_SESSION_COST_CARD_COUNT ||
      shownCards.length < cards.length,
    cardClassName,
    wrapBelow,
  });

  if (shouldRenderHonestLoading) {
    return (
      <SummaryMetricsLoadingRow
        cardClassName={resolvedCardClassName}
        cards={[
          ...(headlineShown
            ? [
                {
                  info: BRANCHES_HEADLINE_INFO,
                  key: BRANCHES_HEADLINE_CARD_ID,
                  label: BRANCHES_HEADLINE_CARD_LABEL,
                  reserveDetail: MATCHING_TOTAL_CAPTION,
                },
              ]
            : []),
          ...branchesSessionCostLoadingCards(hiddenCardIds),
          ...shownCards.map((card) => ({
            info: card.info,
            key: card.id,
            label: card.label ?? branchMetricLabel(card.id),
          })),
        ]}
        className={className}
        deltaPlaceholder={comparisonShellPlaceholder(
          reservesPendingComparisonSlot
        )}
        loadingDetail={LIST_SUMMARY_LOADING_DETAIL}
        wrapBelow={wrapBelow}
      />
    );
  }

  return (
    <SummaryCardRow
      className={className}
      density={CardDensity.Compact}
      wrapBelow={wrapBelow}
    >
      {headlineShown ? (
        <BranchesHeadlineCard
          className={resolvedCardClassName}
          isError={isError}
          matchingTotal={matchingTotal}
          metrics={metrics}
        />
      ) : null}
      <BranchesSessionCostCards
        cardClassName={resolvedCardClassName}
        hiddenCardIds={hiddenCardIds}
        isError={isError}
        matchingTotal={matchingTotal}
        sessionCost={sessionCost}
      />
      {shownCards.map((card) => (
        <CanonicalMetricCard
          card={card}
          cardClassName={resolvedCardClassName}
          githubConnect={githubConnect}
          hidden={hidden.has(card.id)}
          isError={isError}
          key={card.id}
          metrics={metrics}
        />
      ))}
    </SummaryCardRow>
  );
}

function comparisonShellPlaceholder(reservesDeltaSlot: boolean | undefined) {
  return reservesDeltaSlot ? SUMMARY_COMPARISON_SHELL_SHIMMER : undefined;
}

function hiddenByGate({
  cards,
  enabled,
  headlineNotComputable,
  metrics,
  isError,
}: {
  cards: readonly CardSpec[];
  enabled: boolean;
  headlineNotComputable: boolean;
  metrics: BranchListMetricBundle | undefined;
  isError: boolean;
}): ReadonlySet<BranchMetricId> {
  if (!(enabled && metrics) || isError) {
    return new Set();
  }

  const hidden = hiddenMetricCardIds({
    cards: [
      { id: BRANCHES_HEADLINE_CARD_ID, notComputable: headlineNotComputable },
      ...cards.map((card) => {
        const current = card.select(metrics).current;
        return {
          id: card.id,
          notComputable:
            current.value == null &&
            current.state !== BranchMetricAvailability.NotApplicable,
        };
      }),
    ],
    enabled: true,
  });

  const neverHidden = new Set<BranchMetricId>([
    BRANCHES_HEADLINE_CARD_ID,
    ...cards.filter((card) => card.neverHidden).map((card) => card.id),
  ]);
  return new Set([...hidden].filter((id) => !neverHidden.has(id)));
}

function selectTotalLocPushed(
  bundle: BranchListMetricBundle
): BranchListMetricValue {
  return bundle.totalLocPushed ?? ABSENT_METRIC;
}

const ABSENT_METRIC: BranchListMetricValue = {
  current: { state: BranchMetricAvailability.Unavailable, value: null },
};
