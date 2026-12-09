import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { NO_COMPARISON_CHIP_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  keysetReadFromPageDataRead,
  SessionsViewTestProviders,
} from "./fixtures/sessions-view-render-fixture";

const hooks = vi.hoisted(() => ({
  useAgentSessionAnalytics: vi.fn(),
  useAgentSessionsPageData: vi.fn(),
  useAgentSessionUsage: vi.fn(),
  useLocalAgentSessionUsage: vi.fn(),
  useIngestProgress: vi.fn(),
  useSessionsViewState: vi.fn(),
  useSharedDateRange: vi.fn(),
  useSearchParamsValue: vi.fn(),
}));

const surface = vi.hoisted(() => ({
  mode: "cloud" as string,
  enabledFlags: new Set<string>(),
}));

const DELTA_CHIP = "metric-delta-chip";
const NO_COMPARISON = NO_COMPARISON_CHIP_LABEL;

let desktopApiDescriptor: PropertyDescriptor | undefined;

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
        hooks.useAgentSessionsPageData.mock.results.at(-1)?.value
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
  useFeatureFlagEnabled: (key: string) => surface.enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => surface.enabledFlags.has(key),
  useFeatureFlagGate: (key: string) => ({
    enabled: surface.enabledFlags.has(key),
    isReady: true,
  }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: surface.enabledFlags.has(key),
    isReady: true,
  }),
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: hooks.useSharedDateRange,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ replace: vi.fn() }),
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
  useDesktopAppCoreMode: () => surface.mode,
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

describe("SessionsView summary deltas (ISS-6041)", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    surface.mode = DesktopAppCoreMode.Cloud;
    surface.enabledFlags = new Set<string>();
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "30d",
      setDateRange: vi.fn(),
    });
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue(
      settledPageDataWithComparison()
    );
    hooks.useAgentSessionUsage.mockReturnValue({
      data: { totalSessions: 50, byRepository: [] },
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

  it("asks the cloud producer for the prior-window comparison and chips it", async () => {
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(hooks.useAgentSessionsPageData).toHaveBeenCalledWith(
      expect.objectContaining({
        comparison: AgentSessionComparisonMode.Prior,
      }),
      expect.anything()
    );
    expect(screen.getAllByTestId(DELTA_CHIP).length).toBeGreaterThan(0);
    expect(screen.getAllByText(NO_COMPARISON).length).toBeGreaterThan(0);
  });

  it("requests the comparison in Local mode", async () => {
    surface.mode = DesktopAppCoreMode.Local;

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(hooks.useAgentSessionsPageData.mock.lastCall?.[0]).toMatchObject({
      comparison: AgentSessionComparisonMode.Prior,
    });
  });

  it("suppresses the chips while the first combined read is still loading", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...settledPageDataWithComparison(),
      data: undefined,
      isLoading: true,
      isFetching: true,
    });

    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(screen.queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("keeps the chips across a page turn", async () => {
    const { rerender } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(screen.getAllByTestId(DELTA_CHIP).length).toBeGreaterThan(0);

    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams("page=2"));
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...settledPageDataWithComparison(),
      isPlaceholderData: true,
      isFetching: true,
    });
    rerender(<SessionsView />);

    expect(screen.getAllByTestId(DELTA_CHIP).length).toBeGreaterThan(0);
  });

  it("suppresses the chips across a time-window change", async () => {
    const { rerender } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await waitFor(() =>
      expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled()
    );
    expect(screen.getAllByTestId(DELTA_CHIP).length).toBeGreaterThan(0);

    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "7d",
      setDateRange: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      ...settledPageDataWithComparison(),
      isPlaceholderData: true,
      isFetching: true,
    });
    rerender(<SessionsView />);

    expect(screen.queryByTestId(DELTA_CHIP)).toBeNull();
  });
});

function settledPageDataWithComparison() {
  return {
    data: {
      list: { items: [{ id: "session-1" }], total: 50 },
      usage: {
        totalSessions: 50,
        totalInputTokens: 1000,
        totalOutputTokens: 250,
        byRepository: [],
        comparison: {
          priorStartDate: "2026-06-14T00:00:00.000Z",
          priorEndDate: "2026-07-13T23:59:59.999Z",
          deltas: { sessions: 25 },
        },
      },
    },
    isFetching: false,
    isPlaceholderData: false,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  };
}
