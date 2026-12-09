import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import { ReadSource } from "@repo/api/src/types/read-source";
import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { queryReadInitiator } from "@repo/app/agents/hooks/read-initiator";
import { SESSION_URL_OWNED_WINDOW_PARAMS } from "@repo/app/agents/lib/session-custom-date-window";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { QueryClient } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  DeadEndFlowPhase,
  DeadEndFlowReason,
  DeadEndFlowState,
  DeadEndFlowTreatment,
} from "../../../../shared/dead-end-telemetry-contract";

import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  keysetReadFromPageDataRead,
  SessionsViewTestProviders,
} from "./fixtures/sessions-view-render-fixture";

type CapturedSurfaceProps = {
  isError: boolean;
  isPending: boolean;
  isSyncing: boolean;
  onRetry: (() => void) | undefined;
  rows: readonly { id: string }[];
};

const captured: { surface: CapturedSurfaceProps | null } = { surface: null };

type CapturedSummaryProps = {
  isError: boolean;
  isLoading: boolean;
};

const capturedSummary: { props: CapturedSummaryProps | null } = {
  props: null,
};

const hooks = vi.hoisted(() => ({
  walkRefetch: vi.fn(),
  useAgentSessionAnalytics: vi.fn(),
  useAgentSessionsPageData: vi.fn(),
  useAgentSessionUsage: vi.fn(),
  useLocalAgentSessionUsage: vi.fn(),
  useIngestProgress: vi.fn(),
  useSessionsViewState: vi.fn(),
  useSharedDateRange: vi.fn(),
  useSearchParamsValue: vi.fn(),
  useFeatureFlagGate: vi.fn(),
  useFeatureFlagGateOptional: vi.fn(),
}));

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));

const setDateRange = vi.hoisted(() => vi.fn());

let desktopApiDescriptor: PropertyDescriptor | undefined;

vi.mock(
  "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@repo/app/agents/components/sessions/sessions-list-surface-v2")
      >();
    const OriginalSurface = original.SessionsListSurfaceV2;
    return {
      ...original,
      SessionsListSurfaceV2: (props: Parameters<typeof OriginalSurface>[0]) => {
        captured.surface = {
          isError: props.isError ?? false,
          isPending: props.isPending ?? false,
          isSyncing: props.isSyncing ?? false,
          onRetry: props.onRetry,
          rows: props.rows,
        };
        return <OriginalSurface {...props} />;
      },
    };
  }
);

vi.mock("@repo/app/agents/components/sessions/sessions-summary-cards", () => ({
  SessionsSummaryCards: (props: { isError: boolean; isLoading: boolean }) => {
    capturedSummary.props = {
      isError: props.isError,
      isLoading: props.isLoading,
    };
    return <div data-testid="sessions-summary-cards" />;
  },
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock(
  "@repo/app/agents/hooks/use-agent-sessions-keyset-groups",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useAgentSessionsKeysetRead: () =>
      keysetReadFromPageDataRead(
        hooks.useAgentSessionsPageData.mock.results.at(-1)?.value,
        { refetch: hooks.walkRefetch }
      ),
  })
);

vi.mock("../use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: hooks.useLocalAgentSessionUsage,
}));

vi.mock("../../../hooks/use-ingest-progress", () => ({
  useIngestProgress: hooks.useIngestProgress,
}));

vi.mock("../../../hooks/use-file-access-blocks", () => ({
  useFileAccessBlocks: () => [],
}));

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("@repo/app/agents/hooks/use-sessions-view-state", () => ({
  useSessionsViewState: hooks.useSessionsViewState,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: hooks.useFeatureFlagGate,
  useFeatureFlagGateOptional: hooks.useFeatureFlagGateOptional,
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: hooks.useSharedDateRange,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => navigation,
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/sessions",
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: hooks.useSearchParamsValue,
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: () => <div data-testid="agent-coaching-tips" />,
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: () => DesktopAppCoreMode.Cloud,
  useDesktopLocalReadReason: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

const EMPTY_USAGE = {
  totalSessions: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  earliestSessionAt: null,
  latestSessionAt: null,
  byRepository: [],
};

function emptyListPageData(total: number) {
  return {
    data: {
      list: { items: [], total, readSource: ReadSource.Cloud },
      usage: EMPTY_USAGE,
    },
    isFetching: false,
    isPlaceholderData: false,
    isLoading: false,
    isError: false,
    refetch: vi.fn().mockResolvedValue(undefined),
  };
}

describe("SessionsView zero-row surfaces (ISS-4494)", () => {
  let refetch: ReturnType<typeof vi.fn>;
  let getAgentMonitorUrl: ReturnType<typeof vi.fn>;
  let recordDeadEndTelemetry: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    captured.surface = null;
    capturedSummary.props = null;
    refetch = vi.fn().mockResolvedValue(undefined);
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: DEFAULT_DATE_RANGE,
      setDateRange,
    });
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
    hooks.useFeatureFlagGate.mockReturnValue({
      enabled: false,
      isReady: true,
    });
    hooks.useFeatureFlagGateOptional.mockReturnValue({
      enabled: false,
      isReady: true,
    });
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...emptyListPageData(0),
      refetch,
    });
    hooks.useAgentSessionUsage.mockReturnValue({
      data: EMPTY_USAGE,
      isFetching: false,
      isPlaceholderData: false,
      isError: false,
    });
    hooks.useAgentSessionAnalytics.mockReturnValue({
      data: { byRepository: [] },
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: EMPTY_USAGE,
      isError: false,
    });
    hooks.useIngestProgress.mockReturnValue(null);
    getAgentMonitorUrl = vi.fn().mockResolvedValue({
      localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
    });
    recordDeadEndTelemetry = vi.fn().mockResolvedValue({ ok: true });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl,
        onDbChanged: vi.fn(() => undefined),
        recordDeadEndTelemetry,
      },
    });
  });

  afterEach(() => {
    cleanup();
    if (desktopApiDescriptor) {
      Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
    desktopApiDescriptor = undefined;
  });

  it("derives a genuinely-empty signal set (available, no active filters) for a ready zero-row read", async () => {
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.getByText(GENUINE_EMPTY)).toBeTruthy());
    expect(screen.queryByText(ERRORED_EMPTY)).toBeNull();
    expect(screen.queryByText(FILTERED_EMPTY)).toBeNull();
    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
    expect(captured.surface?.rows.length).toBe(0);
  });

  it("holds the read closed and keeps the body loading while the view restores", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: false,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });

    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
      refetch,
    });

    const { rerender } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy()
    );
    expect(readGateCalls().length).toBeGreaterThan(0);
    expect(readGateCalls()).not.toContain(true);
    expect(renderedEmptyStateReasons()).toEqual([]);
    expect(capturedSummary.props?.isLoading).toBe(true);

    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...emptyListPageData(0),
      refetch,
    });
    rerender(<SessionsView />);

    await waitFor(() => expect(screen.getByText(GENUINE_EMPTY)).toBeTruthy());
    expect(readGateCalls().at(-1)).toBe(true);
    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
  });

  it("does not turn an unproven no-data read into a settled empty list", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
      isLoadingError: false,
      refetch,
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.getByTestId(SESSIONS_LIST_SKELETON_TEST_ID)).toBeTruthy()
    );
    expect(renderedEmptyStateReasons()).toEqual([]);
  });

  it("keeps a gated cached-error read loading instead of rendering an empty or unavailable list", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: false,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy()
    );
    expect(readGateCalls()).not.toContain(true);
    expect(renderedEmptyStateReasons()).toEqual([]);
    expect(capturedSummary.props?.isLoading).toBe(true);
  });

  it("derives an active-filters signal when a non-default window narrows the scope to zero rows", async () => {
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "30d",
      setDateRange,
    });
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.getByText(FILTERED_EMPTY)).toBeTruthy());
    expect(screen.queryByText(ERRORED_EMPTY)).toBeNull();
    expect(screen.queryByText(GENUINE_EMPTY)).toBeNull();

    fireEvent.click(clearFiltersControlInEmptyCard());
    expect(setDateRange).toHaveBeenCalledWith(DEFAULT_DATE_RANGE);
  });

  it("derives an active-filters signal when a search term narrows the scope to zero rows", async () => {
    hooks.useSearchParamsValue.mockReturnValue(
      new URLSearchParams("search=widget")
    );
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.getByText(FILTERED_EMPTY)).toBeTruthy());

    fireEvent.click(clearFiltersControlInEmptyCard());
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    const replacedUrl = navigation.replace.mock.calls.at(-1)?.[0] as string;
    expect(replacedUrl).not.toContain("search");
    for (const param of SESSION_URL_OWNED_WINDOW_PARAMS) {
      expect(replacedUrl).not.toContain(param);
    }
  });

  it("marks the list unavailable (not a false all-clear) when the read errors with no rows, and Retry re-runs it", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    });
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.getByText(ERRORED_EMPTY)).toBeTruthy());
    expect(screen.queryByText(SYNCING_EMPTY)).toBeNull();

    const callsBeforeRetry = getAgentMonitorUrl.mock.calls.length;
    const settledKey = { client: settledQueryClient(), queryKey: ["s"] };
    let retryInitiator: string | undefined;
    refetch.mockImplementation(() => {
      retryInitiator = queryReadInitiator(settledKey);
      return Promise.resolve(undefined);
    });
    captured.surface?.onRetry?.();
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(hooks.walkRefetch).toHaveBeenCalledTimes(1);
    expect(retryInitiator).toBe(ReadInitiator.User);
    expect(queryReadInitiator(settledKey)).toBe(ReadInitiator.Background);
    await waitFor(() =>
      expect(getAgentMonitorUrl.mock.calls.length).toBeGreaterThan(
        callsBeforeRetry
      )
    );
  });

  it("counts the unavailable list as a dead end, and records the Retry the user takes (ISS-7249)", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      refetch,
    });
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.getByText(ERRORED_EMPTY)).toBeTruthy());
    await waitFor(() => expect(recordDeadEndTelemetry).toHaveBeenCalled());

    expect(recordDeadEndTelemetry.mock.calls[0]?.[0]).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      phase: DeadEndFlowPhase.Rendered,
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      retryOffered: true,
      retryAttempt: 0,
    });
    const renderedCount = recordDeadEndTelemetry.mock.calls.length;

    captured.surface?.onRetry?.();
    expect(refetch).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        recordDeadEndTelemetry.mock.calls.some(
          (call) => call[0]?.phase === DeadEndFlowPhase.RetryAttempted
        )
      ).toBe(true)
    );
    expect(recordDeadEndTelemetry.mock.calls.length).toBeGreaterThan(
      renderedCount
    );
  });

  it("folds a resolved-but-usage-failed read into the summary bar's error state (no false zeroes)", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [{ id: "session-1" }],
          total: 1,
          readSource: ReadSource.Cloud,
        },
        usage: undefined,
        usageError: true,
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
      refetch,
    });
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.getByTestId("sessions-summary-cards")).toBeTruthy()
    );
    expect(capturedSummary.props?.isError).toBe(true);
    expect(capturedSummary.props?.isLoading).toBe(false);
  });

  it("shows the first rows and rewrites nothing for a legacy ?page= (PLN-2230 AC-002)", async () => {
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams("page=2"));
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [{ id: "session-1" }],
          total: 60,
          readSource: ReadSource.Cloud,
        },
        usage: { ...EMPTY_USAGE, totalSessions: 60 },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
      refetch,
    });
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(captured.surface?.rows.map((row) => row.id)).toEqual(["session-1"]);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("does not render the WARM default-view cache while the view restores", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: false,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...warmListPageData(),
      refetch,
    });

    const { rerender } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.getByText(SESSIONS_LIST_LOADING_LABEL)).toBeTruthy()
    );
    expect(captured.surface?.rows.length).toBe(0);
    expect(capturedSummary.props?.isLoading).toBe(true);
    expect(readGateCalls()).not.toContain(true);

    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
      hiddenSummaryCards: new Set<string>(),
      toggleSummaryCard: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      columnOrder: undefined,
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
      resetView: vi.fn(),
    });
    rerender(<SessionsView />);

    await waitFor(() => expect(captured.surface?.rows.length).toBe(1));
    expect(screen.queryByText(SESSIONS_LIST_LOADING_LABEL)).toBeNull();
  });
});

function readGateCalls(): (boolean | undefined)[] {
  return hooks.useAgentSessionsPageData.mock.calls.map(
    (call: unknown[]) => (call[1] as { enabled?: boolean } | undefined)?.enabled
  );
}

function warmListPageData() {
  return {
    data: {
      list: {
        items: [{ id: "session-warm-cache" }],
        total: 1,
        readSource: ReadSource.Cloud,
      },
      usage: EMPTY_USAGE,
    },
    isFetching: false,
    isPlaceholderData: false,
    isLoading: false,
    isError: false,
  };
}

const ERRORED_EMPTY = "Couldn't load sessions";
const SYNCING_EMPTY = "Getting your sessions ready";
const FILTERED_EMPTY = "No matching sessions";
const GENUINE_EMPTY = "No sessions yet";
const CLEAR_FILTERS_ACTION = "Clear filters";
const SESSIONS_LIST_SKELETON_TEST_ID = "sessions-list-skeleton";
function clearFiltersControlInEmptyCard(): HTMLElement {
  return within(screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).getByRole(
    "button",
    { name: CLEAR_FILTERS_ACTION }
  );
}

function renderedEmptyStateReasons(): string[] {
  return [GENUINE_EMPTY, FILTERED_EMPTY, ERRORED_EMPTY, SYNCING_EMPTY].filter(
    (copy) => screen.queryByText(copy) !== null
  );
}

function settledQueryClient(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(["s"], 1);
  return client;
}
