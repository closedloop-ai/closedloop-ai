import { ReadSource } from "@repo/api/src/types/read-source";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SESSIONS_SEARCH_PARAM } from "@repo/app/agents/lib/session-url-scope-params";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import { SessionsViewTestProviders } from "./fixtures/sessions-view-render-fixture";

const hooks = vi.hoisted(() => ({
  enabledFlags: new Set<string>(),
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
  useFeatureFlagEnabled: (key: string) => hooks.enabledFlags.has(key),

  useFeatureFlagEnabledOptional: (key: string) => hooks.enabledFlags.has(key),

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

describe("SessionsView search term (ISS-13035)", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    hooks.enabledFlags.clear();
    surface.props = undefined;
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "7d",
      setDateRange: vi.fn(),
    });
    hooks.useSearchParamsValue.mockReturnValue(
      new URLSearchParams("search=feature")
    );
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      groupBy: SessionGroupBy.None,
      setGroupBy: vi.fn(),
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

  function listFilters() {
    return hooks.useAgentSessionsPageData.mock.calls.at(-1)?.[0] as
      | Record<string, unknown>
      | undefined;
  }

  it("DESKTOP-SEARCH-2 sends the term to the cloud list route", async () => {
    render(<SessionsView />, { wrapper: SessionsViewTestProviders });
    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );

    expect(listFilters()?.listSearch).toBe("feature");
  });

  it("DESKTOP-SEARCH-3 chips the Labs term and its remove writes the URL without it", async () => {
    render(<SessionsView />, { wrapper: SessionsViewTestProviders });
    await waitFor(() =>
      expect(screen.queryByTestId(SESSIONS_HISTORY_LIST_TEST_ID)).toBeTruthy()
    );

    fireEvent.click(screen.getByLabelText(LABS_TERM_CHIP_REMOVE_LABEL));

    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    const href = navigation.replace.mock.calls.at(-1)?.[0];
    expect(typeof href).toBe("string");
    const query = new URLSearchParams(String(href).split("?")[1] ?? "");
    expect(query.has(SESSIONS_SEARCH_PARAM)).toBe(false);
  });
});

const LABS_TERM_CHIP_REMOVE_LABEL = "Remove Search: feature filter";
