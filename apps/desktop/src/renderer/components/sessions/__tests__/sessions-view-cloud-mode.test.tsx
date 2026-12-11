import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import { ReadSource } from "@repo/api/src/types/read-source";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import {
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS,
  SessionsSummaryCardId,
} from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import {
  SessionSortDir,
  SessionSortKey,
} from "@repo/app/agents/lib/session-sort-group";
import { SESSIONS_OWNER_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import {
  EMPTY_SESSIONS_REMEMBERED_STORE,
  sessionsListRoute,
} from "./fixtures/sessions-remembered-store";
import {
  keysetReadFromPageDataRead,
  SessionsViewTestProviders,
} from "./fixtures/sessions-view-render-fixture";

const hooks = vi.hoisted(() => ({
  useAgentSessionsKeysetRead: vi.fn(),
  useAgentSessionAnalytics: vi.fn(),
  useAgentSessionsPageData: vi.fn(),
  useAgentSessionUsage: vi.fn(),
  useLocalAgentSessionUsage: vi.fn(),
  useIngestProgress: vi.fn(),
  useSessionsViewState: vi.fn(),
  useSharedDateRange: vi.fn(),
  useSearchParamsValue: vi.fn(),
}));

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
}));

const surface = vi.hoisted(() => ({
  props: undefined as { exportItem?: unknown } | undefined,
}));

let desktopApiDescriptor: PropertyDescriptor | undefined;

vi.mock(
  "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@repo/app/agents/components/sessions/sessions-list-surface-v2")
      >();
    return {
      ...original,
      SessionsListSurfaceV2: (
        props: Parameters<typeof original.SessionsListSurfaceV2>[0]
      ) => {
        surface.props = props;
        return <original.SessionsListSurfaceV2 {...props} />;
      },
    };
  }
);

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
    useAgentSessionsKeysetRead: (...args: unknown[]) => {
      hooks.useAgentSessionsKeysetRead(...args);
      return keysetReadFromPageDataRead(
        hooks.useAgentSessionsPageData.mock.results.at(-1)?.value
      );
    },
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
  useFeatureFlagGate: () => ({
    enabled: false,
    isReady: true,
  }),
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
  }),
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

const ALWAYS_AVAILABLE_CARD_COUNT = 3;

describe("SessionsView cloud mode", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    surface.props = undefined;
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "7d",
      setDateRange: vi.fn(),
    });
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [{ id: "session-1" }],
          total: 50,
          readSource: ReadSource.Cloud,
        },
        usage: {
          totalSessions: 50,
          totalInputTokens: 1000,
          totalOutputTokens: 250,
          earliestSessionAt: "2026-07-01T00:00:00.000Z",
          latestSessionAt: "2026-07-02T00:00:00.000Z",
          byRepository: [],
        },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    hooks.useAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 50,
        totalInputTokens: 1000,
        totalOutputTokens: 250,
        earliestSessionAt: "2026-07-01T00:00:00.000Z",
        latestSessionAt: "2026-07-02T00:00:00.000Z",
        byRepository: [],
      },
      isFetching: false,
      isPlaceholderData: false,
      isError: false,
    });
    hooks.useAgentSessionAnalytics.mockReturnValue({
      data: { byRepository: [] },
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 50,
        totalInputTokens: 1000,
        totalOutputTokens: 250,
        byRepository: [],
      },
      isError: false,
    });
    hooks.useIngestProgress.mockReturnValue(null);
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl: vi
          .fn()
          .mockRejectedValue(new Error("local monitor unavailable")),
        onDbChanged: vi.fn(() => undefined),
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

  it("enables the cloud sessions query and renders rows even when the local monitor is unavailable", async () => {
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );

    expect(hooks.useAgentSessionsPageData).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: true })
    );

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(LOCAL_SESSION_SOURCE_STATUSES.unavailable).toBe("unavailable");
  });

  it("shares a stable UTC-day lower bound across remounts and auxiliary reads", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-07T12:00:00.000Z"));

    try {
      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });
      const firstStartDate =
        hooks.useAgentSessionsPageData.mock.lastCall?.[0]?.startDate;
      expect(
        hooks.useLocalAgentSessionUsage.mock.lastCall?.[0]?.startDate
      ).toBe(firstStartDate);
      expect(hooks.useAgentSessionAnalytics.mock.lastCall?.[0]?.startDate).toBe(
        firstStartDate
      );
      cleanup();
      vi.setSystemTime(new Date("2026-08-07T23:59:59.999Z"));

      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });
      expect(hooks.useAgentSessionsPageData.mock.lastCall?.[0]?.startDate).toBe(
        firstStartDate
      );
      cleanup();
      vi.setSystemTime(new Date("2026-08-08T00:00:00.000Z"));

      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });
      expect(
        hooks.useAgentSessionsPageData.mock.lastCall?.[0]?.startDate
      ).not.toBe(firstStartDate);
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests a window that includes the in-progress UTC day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-07T12:00:00.000Z"));

    try {
      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      const filters = hooks.useAgentSessionsPageData.mock.lastCall?.[0];
      expect(filters?.endDate).toBe("2026-08-07T23:59:59.999Z");
      expect(filters?.startDate).toBe("2026-08-01T00:00:00.000Z");
      expect(Date.parse(filters?.endDate ?? "")).toBeGreaterThan(Date.now());
      expect(
        hooks.useLocalAgentSessionUsage.mock.lastCall?.[0]?.startDate
      ).toBe(filters?.startDate);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the rows as one keyset walk from the first row, whatever a legacy ?page= says (PLN-2230 AC-002)", async () => {
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams("page=2"));

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    const [filters, options] =
      hooks.useAgentSessionsKeysetRead.mock.lastCall ?? [];
    expect(filters).not.toHaveProperty("offset");
    expect(filters).not.toHaveProperty("limit");
    expect(options).toEqual(
      expect.objectContaining({ enabled: true, limit: DEFAULT_TABLE_PAGE_SIZE })
    );
  });

  it("seeds facet filters from the hash URL on mount (detail→back restore)", async () => {
    hooks.useSearchParamsValue.mockReturnValue(
      new URLSearchParams("owner=user-1&status=active&status=inactive&page=2")
    );
    const route = sessionsListRoute(
      "owner=user-1&status=active&status=inactive&page=2"
    );

    render(<SessionsView />, {
      wrapper: ({ children }) => (
        <SessionsViewTestProviders>{route(children)}</SessionsViewTestProviders>
      ),
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(hooks.useAgentSessionsKeysetRead).toHaveBeenCalledWith(
      expect.objectContaining({
        statuses: ["active", "inactive"],
        userIds: ["user-1"],
      }),
      expect.anything()
    );
  });

  it("paints the cloud values with no skeleton while a first-launch import runs (healthy cloud read wins)", async () => {
    hooks.useIngestProgress.mockReturnValue({
      byHarness: [],
      total: 7,
      processed: 6,
      preparing: false,
      complete: false,
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: undefined,
      isError: false,
    });

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );
    expect(screen.queryByText("Sessions")).toBeTruthy();
    expect(screen.queryByText("50")).toBeTruthy();
    expect(screen.queryByText("Importing your history")).toBeNull();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
  });

  it("skeletons the always-available cards while an import runs on the cloud-failure fallback path", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
    });
    hooks.useIngestProgress.mockReturnValue({
      byHarness: [],
      total: 7,
      processed: 6,
      preparing: false,
      complete: false,
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: undefined,
      isError: false,
    });

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );
    expect(screen.queryByText("Sessions")).toBeTruthy();
    expect(screen.queryByText(TOKENS_CARD_LABEL)).toBeTruthy();
    expect(screen.getAllByText("Importing your history").length).toBe(
      ALWAYS_AVAILABLE_CARD_COUNT
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(
      ALWAYS_AVAILABLE_CARD_COUNT
    );

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
  });

  it("skeletons on the cloud-failure path even after the local read resolves to a still-zero summary", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
    });
    hooks.useIngestProgress.mockReturnValue({
      byHarness: [],
      total: 7,
      processed: 6,
      preparing: false,
      complete: false,
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        apiEstimatedCost: 0,
        byRepository: [],
      },
      isError: false,
    });

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );
    expect(screen.queryByText("Sessions")).toBeTruthy();
    expect(screen.queryByText(TOKENS_CARD_LABEL)).toBeTruthy();
    expect(screen.getAllByText("Importing your history").length).toBe(
      ALWAYS_AVAILABLE_CARD_COUNT
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(
      ALWAYS_AVAILABLE_CARD_COUNT
    );

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
  });

  it("renders a genuine 0 on the Sessions card when the cloud read is confirmed-empty", async () => {
    hooks.useIngestProgress.mockReturnValue(null);
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: { items: [], total: 0, readSource: ReadSource.Cloud },
        usage: {
          totalSessions: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          byRepository: [],
        },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 99,
        totalInputTokens: 5,
        totalOutputTokens: 5,
        apiEstimatedCost: 1,
        byRepository: [],
      },
      isError: false,
    });

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(screen.queryByText("Sessions")).toBeTruthy());
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(screen.getAllByText("0").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("99")).toBeNull();

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
  });

  it("enables the local fallback read on a fresh cloud failure (no settled list data)", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: true,
      isLoadingError: true,
    });
    hooks.useIngestProgress.mockReturnValue(null);
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 42,
        totalInputTokens: 100,
        totalOutputTokens: 20,
        apiEstimatedCost: 3,
        byRepository: [],
      },
      isError: false,
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );
    await waitFor(() =>
      expect(hooks.useLocalAgentSessionUsage).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ enabled: true })
      )
    );
    expect(screen.queryByText("42")).toBeTruthy();
    expect(screen.getAllByText("From local history").length).toBe(
      ALWAYS_AVAILABLE_CARD_COUNT
    );

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
  });

  it("forwards an active column sort into the server query", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: SessionSortKey.Started,
      sortDir: SessionSortDir.Asc,
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(hooks.useAgentSessionsPageData).toHaveBeenCalledWith(
      expect.objectContaining({
        sortBy: SessionSortKey.Started,
        sortDir: SessionSortDir.Asc,
      }),
      expect.anything()
    );
  });
  it("hands the toolbar an export row once the saved view has restored", async () => {
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(surface.props?.exportItem).toBeTruthy();
  });

  it("withholds the export row while the saved view is still restoring", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: false,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(surface.props?.exportItem).toBeFalsy();
  });

  it("draws the assignee as Owner, and the user only when assignee is omitted", async () => {
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      secondarySorts: [],
      setSecondarySorts: vi.fn(),
      visibleColumns: new Set<string>(["name", SESSIONS_OWNER_COLUMN_ID]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [
            {
              assignee: ownerPerson("assignee", "Ada", "Lovelace"),
              id: "session-assigned",
              name: "Assigned session",
              user: ownerPerson("uploader", "Sam", "Uploader"),
            },
            {
              id: "session-omitted",
              name: "Older producer session",
              user: ownerPerson("recorder", "Rae", "Recorder"),
            },
          ],
          total: 2,
          readSource: ReadSource.Cloud,
        },
        usage: { totalSessions: 2, byRepository: [] },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    expect(
      (await screen.findAllByText("Ada Lovelace", { exact: true })).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Rae Recorder", { exact: true }).length
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Sam Uploader", { exact: true })).toBeNull();
  });
});

function ownerPerson(id: string, firstName: string, lastName: string) {
  return {
    avatarUrl: null,
    email: `${id}@example.test`,
    firstName,
    id: `user-${id}`,
    lastName,
  };
}

const TOKENS_CARD_LABEL =
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
    SessionsSummaryCardId.Tokens
  ];
