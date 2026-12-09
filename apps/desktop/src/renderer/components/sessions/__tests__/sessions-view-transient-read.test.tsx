import {
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS,
  SessionsSummaryCardId,
} from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import { queryRetryDelay } from "@repo/app/shared/query/query-client";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE } from "../../../../shared/shared-agent-sessions-contract";
import { TransientSourceError } from "../../../shared/transient-source-error";
import {
  DesktopAppCoreMode,
  DesktopLocalReadReason,
} from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import { SessionsViewTestProviders } from "./fixtures/sessions-view-render-fixture";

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

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));

let desktopApiDescriptor: PropertyDescriptor | undefined;

const SYNCING_TITLE = "Getting your sessions ready";
const OUTAGE_TITLE = "Couldn't load sessions";

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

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
  useDesktopAppCoreMode: () => DesktopAppCoreMode.Local,
  useDesktopLocalReadReason: () => DesktopLocalReadReason.SignedOut,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

async function renderSettled(): Promise<void> {
  render(<SessionsView />, {
    wrapper: SessionsViewTestProviders,
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("SessionsView transient db-host read (ISS-4483)", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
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
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });
    hooks.useAgentSessionUsage.mockReturnValue({
      data: undefined,
      isFetching: false,
      isPlaceholderData: false,
      isError: false,
    });
    hooks.useAgentSessionAnalytics.mockReturnValue({ data: undefined });
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: undefined,
      isError: false,
    });
    hooks.useIngestProgress.mockReturnValue(null);
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl: vi
          .fn()
          .mockResolvedValue({ localSessionSourceStatus: "ready" }),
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

  it("routes a settled TRANSIENT error to the reconnecting surface, not the hard error, and HOLDS the card labels while skeletoning only the values (no fake 0)", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      error: new TransientSourceError(
        "Agent sessions source failed.",
        SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE
      ),
      fetchStatus: "fetching",
      failureCount: 1,
      isFetching: true,
      isPlaceholderData: false,
      refetch: vi.fn().mockResolvedValue(undefined),
    });

    await renderSettled();

    expect(screen.getByText(SYNCING_TITLE)).not.toBeNull();
    expect(screen.queryByText(OUTAGE_TITLE)).toBeNull();
    expect(screen.getByText("Sessions")).not.toBeNull();
    expect(screen.getByText(TOKENS_CARD_LABEL)).not.toBeNull();
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("still surfaces the hard error for a settled PERSISTENT (fatal) error", async () => {
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      isLoadingError: true,
      error: new Error("SQLITE_CORRUPT: database disk image is malformed"),
      isFetching: false,
      isPlaceholderData: false,
      refetch: vi.fn().mockResolvedValue(undefined),
    });

    await renderSettled();

    expect(screen.getByText(OUTAGE_TITLE)).not.toBeNull();
    expect(screen.queryByText(SYNCING_TITLE)).toBeNull();
  });

  it("does not let a CACHED transient usage error refetch through the closed restore gate", async () => {
    vi.useFakeTimers();
    try {
      const refetch = vi.fn().mockResolvedValue(undefined);
      hooks.useAgentSessionsPageData.mockReturnValue({
        data: {
          sessions: [],
          total: 0,
          usage: undefined,
          usageError: true,
          usageErrorTransient: true,
        },
        isLoading: false,
        isError: false,
        isFetching: false,
        isPlaceholderData: false,
        refetch,
      });
      setViewReady(false);

      const { rerender } = render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          queryRetryDelay(0) + queryRetryDelay(1)
        );
      });

      expect(refetch).not.toHaveBeenCalled();

      setViewReady(true);
      rerender(<SessionsView />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(queryRetryDelay(0));
      });

      expect(refetch).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

function setViewReady(isViewReady: boolean) {
  hooks.useSessionsViewState.mockReturnValue({
    rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
    isViewReady,
    sortKey: null,
    sortDir: "desc",
    visibleColumns: new Set<string>(["name"]),
    setSort: vi.fn(),
    toggleColumn: vi.fn(),
  });
}

const TOKENS_CARD_LABEL =
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
    SessionsSummaryCardId.Tokens
  ];
