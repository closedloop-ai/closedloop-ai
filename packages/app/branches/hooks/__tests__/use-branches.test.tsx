import type {
  BranchAnalytics,
  BranchKpi,
  BranchListResponse,
  BranchPageDetail,
  BranchRow,
  BranchUsageSummary,
} from "@repo/api/src/types/branch";
import {
  BranchCommentsState,
  type BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import {
  keepPreviousData,
  type QueryClient,
  useQueryClient,
} from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type {
  BranchesDataSource,
  BranchQueryFilters,
} from "../../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import {
  BRANCH_DETAIL_REFRESH_FOLLOW_UP_DELAY_MS,
  BRANCH_DETAIL_REFRESH_FOLLOW_UP_LIMIT,
} from "../use-branch-detail-refresh-follow-up";
import {
  branchesKeys,
  useBranchAnalytics,
  useBranchComments,
  useBranchDetail,
  useBranchesPageData,
  useBranchTrace,
  useBranchUsage,
} from "../use-branches";

const EMPTY_KPI: BranchKpi = {
  value: null,
  state: "unavailable",
  baseline30d: null,
  deltaPct: null,
};

const USAGE_FIXTURE: BranchUsageSummary = {
  viewerScope: "self",
  totalBranches: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCacheReadTokens: 0,
  totalCacheWriteTokens: 0,
  totalEstimatedCost: 0,
  subscriptionEstimatedCost: 0,
  apiEstimatedCost: 0,
  hourBuckets: [],
  phaseStacks: [],
  byActor: [],
};

const ANALYTICS_FIXTURE: BranchAnalytics = {
  viewerScope: "self",
  medianPrSize: EMPTY_KPI,
  mergeRate: EMPTY_KPI,
  medianTimeToMergeMs: EMPTY_KPI,
  activePrCount: EMPTY_KPI,
  mergedCount: EMPTY_KPI,
  leadTimeForChangeMs: EMPTY_KPI,
  locPerDollar: EMPTY_KPI,
  totalSpendUsd: EMPTY_KPI,
  activeBranchCount: EMPTY_KPI,
  buildVsReworkSplit: { buildPct: null, reworkPct: null, state: "unavailable" },
};

function makeBranchRow(id: string): BranchRow {
  return {
    id,
    branchName: "main",
    baseBranch: null,
    repoFullName: null,
    owner: null,
    status: "open",
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    sessionIds: [],
  };
}

function makeDetail(id: string): BranchPageDetail {
  return {
    ...makeBranchRow(id),
    prBody: null,
    prBodyHtmlUrl: null,
    headSha: null,
    mergeCommitSha: null,
    mergedAt: null,
    closedAt: null,
    openedAt: null,
    commits: [],
    sessions: [],
    mergedTrace: [],
    leadTime: { firstActivityT: null, lastActivityT: null, idleSpans: [] },
    linkedPrNumbers: [],
    linkedArtifacts: [],
  };
}

type SpyingSource = BranchesDataSource & {
  listSpy: ReturnType<typeof vi.fn>;
  detailSpy: ReturnType<typeof vi.fn>;
  commentsSpy: ReturnType<typeof vi.fn>;
  traceSpy: ReturnType<typeof vi.fn>;
  usageSpy: ReturnType<typeof vi.fn>;
  analyticsSpy: ReturnType<typeof vi.fn>;
  listStatusOrderingSpy: ReturnType<typeof vi.fn>;
};

function spyingSource(scope = "local"): SpyingSource {
  const listSpy = vi.fn((_filters: BranchQueryFilters) =>
    Promise.resolve({ items: [], total: 0, viewerScope: "self" as const })
  );
  const detailSpy = vi.fn((id: string) => Promise.resolve(makeDetail(id)));
  const commentsSpy = vi.fn((id: string) =>
    Promise.resolve(makeCommentsResponse(id))
  );
  const traceSpy = vi.fn((_id: string, _options?: { signal?: AbortSignal }) =>
    Promise.resolve(unavailableBranchTraceResult())
  );
  const usageSpy = vi.fn((_filters: BranchQueryFilters) =>
    Promise.resolve(USAGE_FIXTURE)
  );
  const analyticsSpy = vi.fn((_filters: BranchQueryFilters) =>
    Promise.resolve(ANALYTICS_FIXTURE)
  );
  const listStatusOrderingSpy = vi.fn(() => Promise.resolve({}));
  return {
    scope,
    list: listSpy,
    detail: detailSpy,
    comments: commentsSpy,
    trace: traceSpy,
    usage: usageSpy,
    analytics: analyticsSpy,
    listStatusOrdering: listStatusOrderingSpy,
    listSpy,
    detailSpy,
    commentsSpy,
    traceSpy,
    usageSpy,
    analyticsSpy,
    listStatusOrderingSpy,
  };
}

function makeCommentsResponse(branchId: string): BranchPrCommentsResponse {
  return {
    branchId,
    state: BranchCommentsState.UnsyncedUnknown,
    comments: [],
    budget: {
      maxComments: 100,
      pageSize: 50,
      maxBodyBytes: 16_384,
      maxResponseBytes: 524_288,
      providerTruncated: false,
      responseTruncated: false,
      omittedComments: 0,
      bodyTruncatedCount: 0,
    },
    providerProofedAt: null,
    stale: false,
    mixedProjection: false,
    prNumber: null,
    prUrl: null,
  };
}

describe("branchesKeys", () => {
  it("places scope between the read-type prefix and the filters/id", () => {
    expect(branchesKeys.list("local", { owner: "alice" })).toEqual([
      "branches",
      "list",
      "local",
      "default",
      { owner: "alice" },
    ]);
    expect(branchesKeys.detail("local", "b1")).toEqual([
      "branches",
      "detail",
      "local",
      "default",
      "b1",
      null,
    ]);
    expect(branchesKeys.comments("local", "b1")).toEqual([
      "branches",
      "comments",
      "local",
      "default",
      "b1",
      null,
    ]);
    expect(branchesKeys.trace("local", "b1")).toEqual([
      "branches",
      "trace",
      "local",
      "default",
      "b1",
    ]);
    expect(branchesKeys.usage("local", {})).toEqual([
      "branches",
      "usage",
      "local",
      "default",
      {},
    ]);
    expect(branchesKeys.analytics("local", {})).toEqual([
      "branches",
      "analytics",
      "local",
      "default",
      {},
    ]);
  });

  it("accepts caller-owned cache identity for org-scoped HTTP reads", () => {
    const identity = { cacheScope: "org:acme" };
    expect(branchesKeys.detail("http", "b1", identity)).toEqual([
      "branches",
      "detail",
      "http",
      "org:acme",
      "b1",
      null,
    ]);
    expect(branchesKeys.comments("http", "b1", identity)).toEqual([
      "branches",
      "comments",
      "http",
      "org:acme",
      "b1",
      null,
    ]);
    expect(branchesKeys.trace("http", "b1", identity)).toEqual([
      "branches",
      "trace",
      "http",
      "org:acme",
      "b1",
    ]);
    expect(branchesKeys.usage("http", {}, identity)).toEqual([
      "branches",
      "usage",
      "http",
      "org:acme",
      {},
    ]);
    expect(branchesKeys.analytics("http", {}, identity)).toEqual([
      "branches",
      "analytics",
      "http",
      "org:acme",
      {},
    ]);
  });

  it("separates selected pull requests by exact repository-qualified identity", () => {
    const selection = {
      repositoryFullName: "closedloop-ai/closedloop-ai",
      pullRequestNumber: 4473,
    };
    expect(branchesKeys.detail("http", "b1", undefined, selection)).toEqual([
      "branches",
      "detail",
      "http",
      "default",
      "b1",
      selection,
    ]);
    expect(branchesKeys.comments("http", "b1", undefined, selection)).toEqual([
      "branches",
      "comments",
      "http",
      "default",
      "b1",
      selection,
    ]);
  });

  it("keeps the unscoped prefixes matching every scope for batch invalidation", () => {
    expect(branchesKeys.details()).toEqual(["branches", "detail"]);
    expect(branchesKeys.commentsRoot()).toEqual(["branches", "comments"]);
    expect(branchesKeys.traces()).toEqual(["branches", "trace"]);
    expect(branchesKeys.usages()).toEqual(["branches", "usage"]);
    expect(branchesKeys.analyticsRoot()).toEqual(["branches", "analytics"]);
  });
});

function ReadProbe({ source }: { source: BranchesDataSource }) {
  const pageData = useBranchesPageData({ owner: "alice" });
  const usage = useBranchUsage({ owner: "alice" });
  const analytics = useBranchAnalytics({ owner: "alice" });
  return (
    <div>
      <span data-testid="pageData">
        {pageData.isSuccess ? `pageData:${source.scope}` : "pageData:loading"}
      </span>
      <span data-testid="usage">
        {usage.isSuccess ? "usage:ok" : "usage:loading"}
      </span>
      <span data-testid="analytics">
        {analytics.isSuccess ? "analytics:ok" : "analytics:loading"}
      </span>
    </div>
  );
}

describe("branch read hooks", () => {
  it("surfaces the list rejection as `error` on the split path", async () => {
    const source = spyingSource("http");
    source.listSpy.mockImplementation(() =>
      Promise.reject(new ApiError("branches forbidden", 403))
    );

    function SplitErrorProbe() {
      const { error } = useBranchesPageData(
        { owner: "alice", limit: 25, offset: 0 },
        { enabled: true, retry: false }
      );
      return (
        <span data-testid="split-error-status">
          {error instanceof ApiError ? String(error.status) : "none"}
        </span>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <SplitErrorProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(
      () =>
        expect(screen.getByTestId("split-error-status")).toHaveTextContent(
          "403"
        ),
      { timeout: 5000 }
    );
  });

  it("keeps the analytics read enabled after the list read fails (ISS-10626)", async () => {
    const source = spyingSource("http");
    source.listSpy.mockImplementation(() =>
      Promise.reject(new ApiError("branches forbidden", 403))
    );
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);
    let client: QueryClient | undefined;

    function FailedListProbe() {
      client = useQueryClient();
      const { error } = useBranchesPageData(
        { owner: "alice", limit: 25, offset: 0 },
        { enabled: true, retry: false }
      );
      return (
        <span data-testid="failed-list-status">
          {error instanceof ApiError ? String(error.status) : "none"}
        </span>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <FailedListProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("failed-list-status")).toHaveTextContent("403")
    );
    const analytics = client
      ?.getQueryCache()
      .findAll({ queryKey: branchesKeys.analyticsRoot() })
      .find((query) => query.observers.length > 0);
    if (!analytics) {
      throw new Error("The analytics read must be mounted");
    }
    expect(analytics.isDisabled()).toBe(false);
    expect(source.analyticsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "alice" })
    );
  });

  it("leaves `error` null when the split list resolves", async () => {
    const source = spyingSource("http");
    source.listSpy.mockResolvedValue({
      items: [makeBranchRow("resolved-branch")],
      total: 1,
      viewerScope: "self",
    });

    function ResolvedErrorProbe() {
      const { data, error } = useBranchesPageData(
        { owner: "alice", limit: 25, offset: 0 },
        { enabled: true }
      );
      return (
        <div>
          <span data-testid="resolved-rows">
            {data?.list.items[0]?.id ?? "none"}
          </span>
          <span data-testid="resolved-error">
            {error === null ? "null" : "present"}
          </span>
        </div>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <ResolvedErrorProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(
      () =>
        expect(screen.getByTestId("resolved-rows")).toHaveTextContent(
          "resolved-branch"
        ),
      { timeout: 5000 }
    );
    expect(screen.getByTestId("resolved-error")).toHaveTextContent("null");
  });

  it("renders the current list while split analytics is still pending", async () => {
    let resolveAnalytics: ((value: BranchAnalytics) => void) | undefined;
    const analyticsPending = new Promise<BranchAnalytics>((resolve) => {
      resolveAnalytics = resolve;
    });
    const source = spyingSource("http");
    source.listSpy.mockResolvedValue({
      items: [makeBranchRow("current-branch")],
      total: 1,
      viewerScope: "self",
    });
    source.analyticsSpy.mockReturnValue(analyticsPending);

    function SplitProbe() {
      const result = useBranchesPageData(
        {
          owner: "alice",
          limit: 25,
          offset: 0,
        },
        { enabled: true }
      );
      return (
        <div>
          <span data-testid="split-row">
            {result.data?.list.items[0]?.id ?? "none"}
          </span>
          <span data-testid="split-analytics">
            {result.analyticsPending ? "analytics:pending" : "analytics:done"}
          </span>
        </div>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <SplitProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("split-row")).toHaveTextContent(
        "current-branch"
      )
    );
    expect(screen.getByTestId("split-analytics")).toHaveTextContent(
      "analytics:pending"
    );
    expect(source.analyticsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "alice" })
    );
    expect(source.analyticsSpy.mock.calls[0][0]).not.toMatchObject({
      limit: 25,
      offset: 0,
      forceRefresh: expect.anything(),
    });

    resolveAnalytics?.(ANALYTICS_FIXTURE);
  });

  it("issues the new key's analytics read while its list read is still pending (ISS-10626)", async () => {
    let resolveBobList: ((value: BranchListResponse) => void) | undefined;
    const source = spyingSource("http");
    source.listSpy.mockImplementation((filters: BranchQueryFilters) => {
      if (filters.owner === "bob") {
        return new Promise<BranchListResponse>((resolve) => {
          resolveBobList = resolve;
        });
      }
      return Promise.resolve({
        items: [makeBranchRow("alice-branch")],
        total: 1,
        viewerScope: "self" as const,
      });
    });
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);

    function SplitProbe({ owner }: { owner: string }) {
      const result = useBranchesPageData(
        { owner },
        { placeholderData: keepPreviousData }
      );
      return (
        <span data-testid="split-row">
          {result.data?.list.items[0]?.id ?? "none"}
        </span>
      );
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <SplitProbe owner="alice" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("split-row")).toHaveTextContent("alice-branch")
    );
    await waitFor(() =>
      expect(source.analyticsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "alice" })
      )
    );
    source.analyticsSpy.mockClear();

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <SplitProbe owner="bob" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("split-row")).toHaveTextContent("alice-branch")
    );
    await waitFor(() =>
      expect(source.listSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "bob" })
      )
    );
    await waitFor(() =>
      expect(source.analyticsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "bob" })
      )
    );
    expect(resolveBobList).toBeDefined();
    expect(screen.getByTestId("split-row")).toHaveTextContent("alice-branch");

    resolveBobList?.({
      items: [makeBranchRow("bob-branch")],
      total: 1,
      viewerScope: "self",
    });

    await waitFor(() =>
      expect(screen.getByTestId("split-row")).toHaveTextContent("bob-branch")
    );
  });

  it("settles a failed analytics read to an error while the list read hangs (ISS-10626)", async () => {
    const source = spyingSource("http");
    source.listSpy.mockReturnValue(new Promise<BranchListResponse>(() => {}));
    source.analyticsSpy.mockRejectedValue(new ApiError("analytics down", 500));

    function HangingListProbe() {
      const { analyticsError, analyticsPending } = useBranchesPageData(
        { owner: "alice" },
        { enabled: true, retry: false }
      );
      return (
        <span data-testid="summary-read">
          {`pending:${analyticsPending} error:${analyticsError}`}
        </span>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <HangingListProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("summary-read")).toHaveTextContent(
        "pending:false error:true"
      )
    );
  });

  it("gates the list and analytics reads on the same readiness flag (ISS-10626)", async () => {
    const source = spyingSource("http");
    source.listSpy.mockReturnValue(new Promise<BranchListResponse>(() => {}));
    source.analyticsSpy.mockResolvedValue(ANALYTICS_FIXTURE);

    function GateProbe({ enabled }: { enabled: boolean }) {
      useBranchesPageData({ owner: "alice" }, { enabled });
      return null;
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <GateProbe enabled={false} />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );
    expect(source.listSpy).not.toHaveBeenCalled();
    expect(source.analyticsSpy).not.toHaveBeenCalled();

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <GateProbe enabled />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );
    await waitFor(() =>
      expect(source.listSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "alice" })
      )
    );
    await waitFor(() =>
      expect(source.analyticsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ owner: "alice" })
      )
    );
  });

  it("keeps same-scope analytics through a failed refetch, then recovers", async () => {
    const source = spyingSource("http");
    source.listSpy.mockResolvedValue({
      items: [makeBranchRow("branch-1")],
      total: 1,
      viewerScope: "self",
    });
    source.analyticsSpy.mockResolvedValueOnce(ANALYTICS_FIXTURE);
    let refetchAnalytics: (() => Promise<unknown>) | undefined;

    function SplitProbe() {
      const result = useBranchesPageData({ owner: "alice" }, { retry: false });
      refetchAnalytics = result.refetchAnalytics;
      return (
        <div>
          <span data-testid="split-analytics-state">
            {result.data?.analytics ? "analytics:present" : "analytics:missing"}
          </span>
          <span data-testid="split-analytics-error">
            {result.analyticsError ? "analytics:error" : "analytics:ok"}
          </span>
        </div>
      );
    }

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <SplitProbe />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("split-analytics-state")).toHaveTextContent(
        "analytics:present"
      )
    );

    source.analyticsSpy.mockRejectedValueOnce(new Error("analytics failed"));
    await act(async () => {
      await refetchAnalytics?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId("split-analytics-error")).toHaveTextContent(
        "analytics:error"
      );
    });
    expect(screen.getByTestId("split-analytics-state")).toHaveTextContent(
      "analytics:present"
    );

    source.analyticsSpy.mockResolvedValueOnce(ANALYTICS_FIXTURE);
    await act(async () => {
      await refetchAnalytics?.();
    });
    await waitFor(() => {
      expect(screen.getByTestId("split-analytics-error")).toHaveTextContent(
        "analytics:ok"
      );
    });
    expect(screen.getByTestId("split-analytics-state")).toHaveTextContent(
      "analytics:present"
    );
  });

  it("delegate the page read/usage/analytics to the injected source with the given filters", async () => {
    const source = spyingSource("local");
    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <ReadProbe source={source} />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => {
      expect(screen.getByTestId("pageData")).toHaveTextContent(
        "pageData:local"
      );
      expect(screen.getByTestId("usage")).toHaveTextContent("usage:ok");
      expect(screen.getByTestId("analytics")).toHaveTextContent("analytics:ok");
    });

    expect(source.listSpy).toHaveBeenCalledWith({ owner: "alice" });
    expect(source.usageSpy).toHaveBeenCalledWith({ owner: "alice" });
    expect(source.analyticsSpy).toHaveBeenCalledWith({ owner: "alice" });
  });

  it("disables the detail query for an empty id and delegates for a present id", async () => {
    const source = spyingSource("local");

    function DetailProbe({ id }: { id: string }) {
      const detail = useBranchDetail(id);
      return (
        <span data-testid="detail">
          {detail.data ? `detail:${detail.data.id}` : "detail:none"}
        </span>
      );
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <DetailProbe id="" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    expect(screen.getByTestId("detail")).toHaveTextContent("detail:none");
    expect(source.detailSpy).not.toHaveBeenCalled();

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <DetailProbe id="repo%2Fowner::main" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("detail")).toHaveTextContent(
        "detail:repo%2Fowner::main"
      )
    );
    expect(source.detailSpy).toHaveBeenCalledWith("repo%2Fowner::main");
  });

  describe("ISS-12278 stale-PR refresh follow-up", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("caps follow-up refetches while every read reports a PR refresh", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const source = spyingSource("http");
      source.detailSpy.mockImplementation((id: string) =>
        Promise.resolve({
          ...makeDetail(id),
          pullRequestRefreshPending: true as const,
        })
      );

      function RefreshProbe() {
        useBranchDetail("branch-1");
        return null;
      }

      render(
        <AppCoreStoryProviders>
          <BranchesDataSourceProvider dataSource={source}>
            <RefreshProbe />
          </BranchesDataSourceProvider>
        </AppCoreStoryProviders>
      );

      await waitFor(() => expect(source.detailSpy).toHaveBeenCalledTimes(1));
      for (
        let followUp = 1;
        followUp <= BRANCH_DETAIL_REFRESH_FOLLOW_UP_LIMIT;
        followUp++
      ) {
        await vi.advanceTimersByTimeAsync(
          BRANCH_DETAIL_REFRESH_FOLLOW_UP_DELAY_MS
        );
        await waitFor(() =>
          expect(source.detailSpy).toHaveBeenCalledTimes(followUp + 1)
        );
      }
      await vi.advanceTimersByTimeAsync(
        BRANCH_DETAIL_REFRESH_FOLLOW_UP_DELAY_MS * 2
      );
      expect(source.detailSpy).toHaveBeenCalledTimes(
        BRANCH_DETAIL_REFRESH_FOLLOW_UP_LIMIT + 1
      );
    });
  });

  it("disables the trace query for an empty id and delegates for a present id", async () => {
    const source = spyingSource("local");

    function TraceProbe({ id }: { id: string }) {
      const trace = useBranchTrace(id);
      return (
        <span data-testid="trace">
          {trace.isSuccess ? `trace:${trace.data.items.length}` : "trace:none"}
        </span>
      );
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <TraceProbe id="" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    expect(screen.getByTestId("trace")).toHaveTextContent("trace:none");
    expect(source.traceSpy).not.toHaveBeenCalled();

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <TraceProbe id="repo%2Fowner::main" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("trace")).toHaveTextContent("trace:0")
    );
    expect(source.traceSpy).toHaveBeenCalledWith(
      "repo%2Fowner::main",
      expect.objectContaining({ signal: expect.any(Object) })
    );
    expect(source.traceSpy.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  });

  it("disables the comments query for an empty id and delegates for a present id", async () => {
    const source = spyingSource("local");

    function CommentsProbe({ id }: { id: string }) {
      const comments = useBranchComments(id);
      return (
        <span data-testid="comments">
          {comments.data
            ? `comments:${comments.data.branchId}`
            : "comments:none"}
        </span>
      );
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <CommentsProbe id="" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    expect(screen.getByTestId("comments")).toHaveTextContent("comments:none");
    expect(source.commentsSpy).not.toHaveBeenCalled();

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <CommentsProbe id="repo%2Fowner::main" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("comments")).toHaveTextContent(
        "comments:repo%2Fowner::main"
      )
    );
    expect(source.commentsSpy).toHaveBeenCalledWith("repo%2Fowner::main");
  });

  describe("interval refetch (PLN-1535 M3.3)", () => {
    async function captureQueryOptions(
      probe: ReactNode,
      queryKey: readonly unknown[]
    ) {
      const source = spyingSource("http");
      let client: QueryClient | undefined;
      function ClientProbe() {
        client = useQueryClient();
        return null;
      }
      render(
        <AppCoreStoryProviders>
          <BranchesDataSourceProvider dataSource={source}>
            <ClientProbe />
            {probe}
          </BranchesDataSourceProvider>
        </AppCoreStoryProviders>
      );
      await waitFor(() =>
        expect(client?.getQueryCache().find({ queryKey })).toBeDefined()
      );
      return client?.getQueryCache().find({ queryKey })?.observers[0]?.options;
    }

    function PageDataProbe() {
      useBranchesPageData({ owner: "alice" });
      return null;
    }

    function DetailProbe({ intervalMs }: { intervalMs?: number }) {
      useBranchDetail(
        "branch-1",
        intervalMs === undefined ? undefined : { refetchInterval: intervalMs }
      );
      return null;
    }

    it("polls the branches list clear of the 90s hydration TTL", async () => {
      const options = await captureQueryOptions(
        <PageDataProbe />,
        branchesKeys.list("http", { owner: "alice" })
      );

      expect(options?.refetchInterval).toBe(120_000);
      expect(options?.refetchIntervalInBackground).not.toBe(true);
    });

    it("polls split analytics on the same visible-tab cadence as rows", async () => {
      const options = await captureQueryOptions(
        <PageDataProbe />,
        branchesKeys.analytics("http", { owner: "alice" })
      );

      expect(options?.refetchInterval).toBe(120_000);
      expect(options?.refetchIntervalInBackground).not.toBe(true);
    });

    it("polls an open branch detail on the approved five-minute visible-tab cadence", async () => {
      const options = await captureQueryOptions(
        <DetailProbe />,
        branchesKeys.detail("http", "branch-1")
      );

      expect(options?.refetchInterval).toBe(300_000);
      expect(options?.refetchIntervalInBackground).not.toBe(true);
    });

    it("lets a caller override the default cadence", async () => {
      const options = await captureQueryOptions(
        <DetailProbe intervalMs={5000} />,
        branchesKeys.detail("http", "branch-1")
      );

      expect(options?.refetchInterval).toBe(5000);
    });
  });

  it("isolates lazy trace reads by caller-owned cache identity", async () => {
    const source = spyingSource("http");

    function TraceProbe({ cacheScope }: { cacheScope: string }) {
      const trace = useBranchTrace("branch-1", undefined, { cacheScope });
      return (
        <span data-testid="trace">
          {trace.isSuccess ? `trace:${cacheScope}` : "trace:none"}
        </span>
      );
    }

    const { rerender } = render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <TraceProbe cacheScope="org:acme" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("trace")).toHaveTextContent("trace:org:acme")
    );

    rerender(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <TraceProbe cacheScope="org:globex" />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(screen.getByTestId("trace")).toHaveTextContent("trace:org:globex")
    );
    expect(source.traceSpy).toHaveBeenCalledTimes(2);
  });
});
