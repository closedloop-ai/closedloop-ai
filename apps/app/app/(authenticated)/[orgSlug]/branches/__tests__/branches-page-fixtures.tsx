import {
  type BranchAnalytics,
  type BranchesPageData,
  BranchKpiState,
  type BranchListResponse,
  type BranchRow,
  BranchStatus,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import { createWrapper } from "@repo/app/shared/test-utils";
import { METRIC_CARD_LABEL_TEXT_SLOT } from "@repo/design-system/components/ui/primitives/metric-card";
import {
  type RenderOptions,
  type RenderResult,
  render,
  screen,
} from "@testing-library/react";
import React, { type ReactNode } from "react";

export const RECENT_ACTIVITY_AT = new Date(
  Date.now() - 24 * 60 * 60 * 1000
).toISOString();

export function makeBranchRow(overrides: Partial<BranchRow> = {}): BranchRow {
  return {
    additions: 42,
    ahead: null,
    baseBranch: "main",
    behind: null,
    branchName: "feature/web-branches",
    checksPassed: null,
    checksStatus: null,
    checksTotal: null,
    deletions: 8,
    estimatedCostUsd: 12.34,
    filesChanged: 5,
    id: "branch-1",
    lastActivityAt: RECENT_ACTIVITY_AT,
    multiPrWarning: false,
    owner: "Ada",
    prNumber: 123,
    prState: null,
    prTitle: "Wire web branches",
    prUrl: "https://github.com/acme/app/pull/123",
    repoFullName: "acme/app",
    reviewDecision: null,
    sessionIds: ["session-1"],
    status: BranchStatus.Open,
    ...overrides,
  };
}

export function makeListResponse(
  items: BranchRow[],
  sessionCostUsd?: Record<string, number>
): BranchListResponse {
  return {
    items,
    total: items.length,
    viewerScope: BranchViewerScope.Organization,
    ...(sessionCostUsd ? { sessionCostUsd } : {}),
  };
}

export function makeAnalytics(): BranchAnalytics {
  const kpi = {
    baseline30d: null,
    deltaPct: null,
    state: BranchKpiState.Available,
    value: 1,
  };
  return {
    activeBranchCount: kpi,
    activePrCount: kpi,
    buildVsReworkSplit: {
      buildPct: 100,
      reworkPct: 0,
      state: BranchKpiState.Available,
    },
    leadTimeForChangeMs: kpi,
    locPerDollar: kpi,
    medianPrSize: kpi,
    medianTimeToMergeMs: kpi,
    mergeRate: kpi,
    mergedCount: kpi,
    totalSpendUsd: kpi,
    viewerScope: BranchViewerScope.Organization,
    canonicalMetrics: makeCanonicalMetrics(),
  };
}

export function cardText(label: string): string {
  const labelEl = screen.getByText(label);
  const card = labelEl.closest("div")?.parentElement?.parentElement;
  return card?.textContent ?? "";
}

export function renderHeaderMock({
  breadcrumbs,
  children,
}: {
  breadcrumbs: Array<{ label: string }>;
  children: ReactNode;
}) {
  return React.createElement(
    "div",
    { "data-testid": "header" },
    React.createElement(
      "h1",
      { className: "sr-only" },
      breadcrumbs.at(-1)?.label
    ),
    children
  );
}

export function makeCanonicalMetrics(): BranchListMetricBundle {
  const current = (value: number) => ({
    current: {
      state: BranchMetricAvailability.Complete,
      value,
    },
  });
  return {
    period: BranchMetricPeriod.ThirtyDays,
    label: BranchMetricComparisonLabel.MonthOverMonth,
    window: {
      startAt: "2026-06-05T00:00:00.000Z",
      endAt: "2026-07-05T00:00:00.000Z",
    },
    cohortSize: 1,
    lastActiveAt: {
      state: BranchMetricAvailability.Complete,
      value: "2026-07-04T00:00:00.000Z",
    },
    activeBranches: current(1),
    locPerDollar: current(1),
    medianPrSize: current(1),
    aiSpendUsd: current(1),
    mergeRatePct: current(1),
  };
}

export function pageDataResult({
  list,
  analytics = makeAnalytics(),
  analyticsError = false,
  error = null,
  isError = false,
  isFetching = false,
  isPending = false,
  isPlaceholderData = false,
}: {
  list?: BranchListResponse;
  analytics?: BranchAnalytics;
  analyticsError?: boolean;
  error?: unknown;
  isError?: boolean;
  isFetching?: boolean;
  isPending?: boolean;
  isPlaceholderData?: boolean;
}): {
  data: BranchesPageData | undefined;
  error: unknown;
  isError: boolean;
  isFetching: boolean;
  isPending: boolean;
  isPlaceholderData: boolean;
} {
  return {
    data: resolvePageData({ list, analytics, analyticsError }),
    error,
    isError,
    isFetching,
    isPending,
    isPlaceholderData,
  };
}

function resolvePageData({
  list,
  analytics,
  analyticsError,
}: {
  list?: BranchListResponse;
  analytics: BranchAnalytics;
  analyticsError: boolean;
}): BranchesPageData | undefined {
  if (!list) {
    return undefined;
  }
  if (analyticsError) {
    return { list, analyticsError: true };
  }
  return { list, analytics };
}

export function renderBranchesPage(
  ui: ReactNode,
  options?: Omit<RenderOptions, "wrapper">
): RenderResult {
  return render(ui, { ...options, wrapper: createWrapper() });
}

export function makeCompleteSummaryAnalytics(): BranchAnalytics {
  const complete = (value: number) => ({
    current: { state: BranchMetricAvailability.Complete, value },
  });
  return {
    ...makeAnalytics(),
    canonicalMetrics: {
      ...makeCanonicalMetrics(),
      totalLocPushed: complete(1000),
      pushedLocPerDollar: complete(4),
    },
  };
}

export function headlineCardLabel(): HTMLElement {
  return screen.getByText(BRANCHES_HEADLINE_CARD_LABEL, {
    selector: CARD_LABEL_SELECTOR,
  });
}

const CARD_DESCRIPTION_SELECTOR = '[data-slot="card-description"]';
const CARD_LABEL_SELECTOR = `${CARD_DESCRIPTION_SELECTOR}, ${CARD_DESCRIPTION_SELECTOR} [data-slot="${METRIC_CARD_LABEL_TEXT_SLOT}"]`;

export function headlineCardText(): string {
  const card = headlineCardLabel().closest("div")?.parentElement?.parentElement;
  return card?.textContent ?? "";
}
