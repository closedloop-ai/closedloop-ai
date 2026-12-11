import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionUsageComparisonDeltas } from "@repo/api/src/types/agent-session-usage-comparison";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import {
  useAgentSessionsPageData,
  useAgentSessionUsage,
} from "@repo/app/agents/hooks/use-agent-sessions";
import {
  buildSessionSummaryDeltas,
  isSessionComparisonPending,
  type SessionSummaryDeltas,
  shouldSuppressSessionComparison,
} from "@repo/app/agents/lib/session-summary-deltas";
import { KPI_NOT_COMPUTED_REASON } from "@repo/app/insights/lib/kpi-no-comparison-copy";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import {
  keepPreviousData,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";
import { SessionsSummaryCardsLoading } from "../sessions-summary-cards-loading";
import { SUMMARY_COMPARISON_PENDING_LABEL } from "../sessions-summary-delta-slots";

const SESSIONS_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 12,
};

const DELTA_CHIP = "metric-delta-chip";
const DELTA_PLACEHOLDER = "kpi-delta-placeholder";
const NO_PRIOR_PERIOD = "No prior period";
const SETTLED_CHIP_TEXT = "+63%";
const SUPERSEDED_SESSIONS = 12;
const SUPERSEDED_CHIP_TEXT = "+12%";
const RETAIN_CACHE_MS = 5 * 60 * 1000;

function usageFixture(
  deltas?: AgentSessionUsageComparisonDeltas
): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 42,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    comparison: deltas
      ? {
          priorStartDate: "2026-05-01T00:00:00.000Z",
          priorEndDate: "2026-07-30T00:00:00.000Z",
          deltas,
        }
      : undefined,
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    mergedLocPerDollar: 3.5,
    mergedPrCount: 7,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 42,
    totalInputTokens: 10,
    totalOutputTokens: 20,
    totalSessions: 12,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, reject, resolve };
}

function Host({
  dateRange,
  comparisonV2Enabled = false,
}: {
  dateRange: DateRange;
  comparisonV2Enabled?: boolean;
}) {
  const query = useAgentSessionUsage(
    { startDate: `${dateRange}-start`, endDate: `${dateRange}-end` },
    { placeholderData: keepPreviousData }
  );
  const deltas = buildSessionSummaryDeltas({
    comparisonV2Enabled,
    current: query.data,
    dateRange,
    pending: isSessionComparisonPending(query),
    suppressed: shouldSuppressSessionComparison(query, true),
  });
  return (
    <SessionsSummaryCards
      deltas={deltas}
      isError={query.isLoadingError}
      isLoading={query.isLoading || query.isPlaceholderData}
      matchingTotal={SESSIONS_TOTAL}
      usage={query.data}
    />
  );
}

function DesktopHost({ dateRange }: { dateRange: DateRange }) {
  const query = useAgentSessionsPageData(
    { startDate: `${dateRange}-start`, endDate: `${dateRange}-end` },
    { placeholderData: keepPreviousData }
  );
  const usage = query.data?.usage;
  const deltas = buildSessionSummaryDeltas({
    comparisonV2Enabled: false,
    current: usage,
    dateRange,
    pending: isSessionComparisonPending(query),
    suppressed: shouldSuppressSessionComparison(query, true),
  });
  return (
    <SessionsSummaryCards
      deltas={deltas}
      isError={query.isLoadingError}
      isLoading={query.isLoading || query.isPlaceholderData}
      matchingTotal={SESSIONS_TOTAL}
      usage={usage}
    />
  );
}

function SupersededUsageProbe({ dateRange }: { dateRange: DateRange }) {
  useAgentSessionUsage(rangeFilters(dateRange));
  return null;
}

function SupersededPageDataProbe({ dateRange }: { dateRange: DateRange }) {
  useAgentSessionsPageData(rangeFilters(dateRange));
  return null;
}

function rangeFilters(dateRange: DateRange) {
  return {
    startDate: `${dateRange}-start`,
    endDate: `${dateRange}-end`,
  };
}

function pageDataFixture(
  deltas?: AgentSessionUsageComparisonDeltas
): AgentSessionsPageData {
  return {
    list: { sessions: [], total: 0 },
    usage: usageFixture(deltas),
  } as unknown as AgentSessionsPageData;
}

function createPageDataSource(
  pageData: AgentSessionsDataSource["pageData"]
): AgentSessionsDataSource {
  return {
    scope: "source",
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage: vi.fn().mockRejectedValue(new Error("usage unused")),
    pageData,
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
  } as unknown as AgentSessionsDataSource;
}

function cachedPageDataMovements(client: QueryClient): (number | undefined)[] {
  return client
    .getQueryCache()
    .getAll()
    .map(
      (query) =>
        (query.state.data as AgentSessionsPageData | undefined)?.usage
          ?.comparison?.deltas.sessions
    );
}

function createSource(
  usage: AgentSessionsDataSource["usage"]
): AgentSessionsDataSource {
  return {
    scope: "source",
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage,
    pageData: vi.fn().mockRejectedValue(new Error("pageData unused")),
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
  } as unknown as AgentSessionsDataSource;
}

function buildQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: RETAIN_CACHE_MS, staleTime: 0 },
    },
  });
}

function wrapper(
  source: AgentSessionsDataSource,
  client: QueryClient = buildQueryClient()
) {
  return ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders enabledFlags={[]}>
      <QueryClientProvider client={client}>
        <AgentSessionsDataSourceProvider dataSource={source}>
          {children}
        </AgentSessionsDataSourceProvider>
      </QueryClientProvider>
    </AppCoreStoryProviders>
  );
}

function cachedComparisonMovements(
  client: QueryClient
): (number | undefined)[] {
  return client
    .getQueryCache()
    .getAll()
    .map(
      (query) =>
        (query.state.data as AgentSessionUsageSummary | undefined)?.comparison
          ?.deltas.sessions
    );
}

function cardFor(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card found for "${label}"`);
  }
  return card;
}

function sessionsCard(): HTMLElement {
  return cardFor(SESSIONS_METRIC_CARD_LABEL);
}

async function reachHeldRevalidation() {
  const held = deferred<AgentSessionUsageSummary>();
  let call = 0;
  const usage = vi.fn().mockImplementation(() => {
    call += 1;
    if (call >= 3) {
      return held.promise;
    }
    return Promise.resolve(usageFixture({ sessions: 63 }));
  });
  const Wrapper = wrapper(createSource(usage));

  const view = render(<Host dateRange="7d" />, { wrapper: Wrapper });

  await waitFor(() =>
    expect(within(sessionsCard()).getByTestId(DELTA_CHIP)).toHaveTextContent(
      SETTLED_CHIP_TEXT
    )
  );

  view.rerender(<Host dateRange="30d" />);
  await waitFor(() =>
    expect(within(sessionsCard()).getByTestId(DELTA_CHIP)).toBeInTheDocument()
  );

  view.rerender(<Host dateRange="7d" />);
  await waitFor(() => expect(usage).toHaveBeenCalledTimes(3));
  return { held, view };
}

describe("Sessions KPI comparison across a range change (ISS-7422)", () => {
  it("keeps the settled comparison while the re-selected range revalidates", async () => {
    const { held } = await reachHeldRevalidation();

    const card = sessionsCard();
    expect(within(card).getByText("12")).toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent(
      SETTLED_CHIP_TEXT
    );

    held.resolve(usageFixture({ sessions: 63 }));
    await waitFor(() =>
      expect(within(sessionsCard()).getByTestId(DELTA_CHIP)).toHaveTextContent(
        SETTLED_CHIP_TEXT
      )
    );
  });

  it("does not announce a wait after the revalidation has failed", async () => {
    const { held } = await reachHeldRevalidation();

    held.reject(new Error("usage refetch failed"));
    await waitFor(() =>
      expect(
        within(sessionsCard()).queryByText(SUMMARY_COMPARISON_PENDING_LABEL)
      ).toBeNull()
    );

    const card = sessionsCard();
    expect(within(card).queryByRole("status")).toBeNull();
    expect(within(card).getByText("12")).toBeInTheDocument();
    expect(within(card).getByText(SESSIONS_METRIC_CARD_LABEL)).toBeVisible();
  });
});

describe("a superseded range cannot overwrite the latest selection (ISS-7422)", () => {
  it("keeps the newest range's comparison when the older read lands after it", async () => {
    const supersededRead = deferred<AgentSessionUsageSummary>();
    const usage = vi
      .fn()
      .mockImplementation((filters: { startDate?: string }) =>
        filters.startDate === "7d-start"
          ? supersededRead.promise
          : Promise.resolve(usageFixture({ sessions: 63 }))
      );
    const client = buildQueryClient();
    const Wrapper = wrapper(createSource(usage), client);

    const view = render(
      <>
        <Host dateRange="7d" />
        <SupersededUsageProbe dateRange="7d" />
      </>,
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(usage).toHaveBeenCalledTimes(1));

    view.rerender(
      <>
        <Host dateRange="30d" />
        <SupersededUsageProbe dateRange="7d" />
      </>
    );
    await waitFor(() =>
      expect(within(sessionsCard()).getByTestId(DELTA_CHIP)).toHaveTextContent(
        SETTLED_CHIP_TEXT
      )
    );
    expect(cachedComparisonMovements(client)).not.toContain(
      SUPERSEDED_SESSIONS
    );

    supersededRead.resolve(usageFixture({ sessions: SUPERSEDED_SESSIONS }));
    await waitFor(() =>
      expect(cachedComparisonMovements(client)).toContain(SUPERSEDED_SESSIONS)
    );

    const card = sessionsCard();
    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent(
      SETTLED_CHIP_TEXT
    );
    expect(within(card).queryByText(SUPERSEDED_CHIP_TEXT)).toBeNull();
  });
});

describe("a superseded range cannot overwrite the latest selection — desktop pageData path (ISS-7422)", () => {
  it("keeps the newest range's comparison when the older pageData read lands after it", async () => {
    const supersededRead = deferred<AgentSessionsPageData>();
    const pageData = vi
      .fn()
      .mockImplementation((filters: { startDate?: string }) =>
        filters.startDate === "7d-start"
          ? supersededRead.promise
          : Promise.resolve(pageDataFixture({ sessions: 63 }))
      );
    const client = buildQueryClient();
    const Wrapper = wrapper(createPageDataSource(pageData), client);

    const view = render(
      <>
        <DesktopHost dateRange="7d" />
        <SupersededPageDataProbe dateRange="7d" />
      </>,
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(pageData).toHaveBeenCalledTimes(1));

    view.rerender(
      <>
        <DesktopHost dateRange="30d" />
        <SupersededPageDataProbe dateRange="7d" />
      </>
    );
    await waitFor(() =>
      expect(within(sessionsCard()).getByTestId(DELTA_CHIP)).toHaveTextContent(
        SETTLED_CHIP_TEXT
      )
    );
    expect(cachedPageDataMovements(client)).not.toContain(SUPERSEDED_SESSIONS);

    supersededRead.resolve(pageDataFixture({ sessions: SUPERSEDED_SESSIONS }));
    await waitFor(() =>
      expect(cachedPageDataMovements(client)).toContain(SUPERSEDED_SESSIONS)
    );

    const card = sessionsCard();
    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent(
      SETTLED_CHIP_TEXT
    );
    expect(within(card).queryByText(SUPERSEDED_CHIP_TEXT)).toBeNull();
  });
});

describe("pending, settled-absent and settled-compared are three states", () => {
  const BOUNDED_LABEL = "vs. prior 90 days";

  function renderStrip(deltas: SessionSummaryDeltas) {
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionsSummaryCards
          deltas={deltas}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={usageFixture()}
        />
      </AppCoreStoryProviders>
    );
    return sessionsCard();
  }

  it("shimmers with an announced loading name while the comparison is pending", () => {
    const card = renderStrip({ label: BOUNDED_LABEL, pending: true });

    expect(
      within(card).getByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeInTheDocument();
    expect(within(card).getByRole("status")).toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("states 'No prior period' only once the read has settled without one", () => {
    const card = renderStrip({ label: BOUNDED_LABEL });

    expect(within(card).getByText(NO_PRIOR_PERIOD)).toBeInTheDocument();
    expect(
      within(card).queryByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeNull();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("grades the movement once the comparison has landed", () => {
    const card = renderStrip({
      label: BOUNDED_LABEL,
      sessions: { delta: 63, deltaPolarity: MetricPolarity.HigherIsBetter },
    });

    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent(
      SETTLED_CHIP_TEXT
    );
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
    expect(
      within(card).queryByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeNull();
  });

  it("keeps the settled sentence on an unbounded range mid-read", () => {
    const card = renderStrip(
      buildSessionSummaryDeltas({
        current: undefined,
        dateRange: "all",
        pending: true,
        suppressed: true,
      })
    );

    expect(within(card).getByText(NO_PRIOR_PERIOD)).toBeInTheDocument();
    expect(
      within(card).queryByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeNull();
  });
});

describe("the delivery pair's pending state (ISS-7422)", () => {
  const PENDING_DELIVERY: SessionSummaryDeltas = {
    deliveryCompared: true,
    label: "vs. prior 90 days",
    pending: true,
  };

  function renderDeliveryStrip() {
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionsSummaryCards
          deltas={PENDING_DELIVERY}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={usageFixture()}
        />
      </AppCoreStoryProviders>
    );
  }

  it("shimmers PRs Shipped while its comparison is in flight", () => {
    renderDeliveryStrip();

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(
      within(card).getByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeInTheDocument();
    expect(within(card).queryByTestId(DELTA_PLACEHOLDER)).toBeNull();
    expect(within(card).getByText("7")).toBeInTheDocument();
  });

  it("never shimmers LOC / $, whose comparison is never computed", () => {
    renderDeliveryStrip();

    const card = cardFor(LOC_PER_DOLLAR_LABEL);
    expect(
      within(card).queryByText(SUMMARY_COMPARISON_PENDING_LABEL)
    ).toBeNull();
    expect(within(card).getByTestId(DELTA_PLACEHOLDER)).toBeInTheDocument();
    expect(
      within(card).getByText(`. ${KPI_NOT_COMPUTED_REASON}`)
    ).toBeInTheDocument();
  });
});

describe("the loading shell's reserved slot is unchanged", () => {
  it("reserves with a bare shimmer and announces nothing per card", () => {
    const { container } = render(
      <SessionsSummaryCardsLoading
        cardClassName=""
        loadingDetail="Loading…"
        locPerDollarLabel={LOC_PER_DOLLAR_LABEL}
        reservesDeltaSlot
      />
    );

    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length
    ).toBeGreaterThanOrEqual(5);
    expect(screen.queryByText(SUMMARY_COMPARISON_PENDING_LABEL)).toBeNull();
    expect(screen.queryByText(NO_PRIOR_PERIOD)).toBeNull();
  });
});
