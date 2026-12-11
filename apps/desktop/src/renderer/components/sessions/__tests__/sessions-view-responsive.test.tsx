import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
} from "@closedloop-ai/design-system/components/ui/grid-table-list-surface";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import {
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS,
  SESSIONS_SUMMARY_CARD_IDS,
  SessionsSummaryCardId,
} from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { ESTIMATED_SESSION_COST_LABEL } from "@repo/app/shared/lib/session-cost-labels";
import { summaryBandRankProbe } from "@repo/app/shared/testing/summary-band-rank-probe";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  keysetReadFromPageDataRead,
  SessionsViewTestProviders,
} from "./fixtures/sessions-view-render-fixture";
import { V1_SUMMARY_BAND_SELECTOR } from "./fixtures/summary-band-selector";

const hooks = vi.hoisted(() => ({
  useAgentSessionAnalytics: vi.fn(),
  useAgentSessionsPageData: vi.fn(),
  useAgentSessionUsage: vi.fn(),
  useSessionsViewState: vi.fn(),
  useSharedDateRange: vi.fn(),
}));

const CONNECT_CTA_LABEL =
  GITHUB_CONNECT_COPY[GitHubConnectAction.SignUp].cardCtaLabel ??
  GITHUB_CONNECT_COPY[GitHubConnectAction.SignUp].ctaLabel;

const GATED_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.SignUp].gatedMetricExplanation;

const auth = vi.hoisted(() => ({
  status: "authenticated" as string,
  beginSignIn: vi.fn(),
}));

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
}));

const enabledFlags = vi.hoisted(() => new Set<string>());

const SCROLLBAR_CUE_CLASS = "scrollbar-overlay";

let desktopApiDescriptor: PropertyDescriptor | undefined;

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

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,

  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock("../use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: () => ({ data: undefined, isError: false }),
}));

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: auth.status },
    beginSignIn: auth.beginSignIn,
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("@repo/app/agents/hooks/use-sessions-view-state", () => ({
  useSessionsViewState: hooks.useSessionsViewState,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),

  useFeatureFlagGate: (key: string) => ({
    enabled: enabledFlags.has(key),
    isReady: true,
  }),

  useFeatureFlagGateOptional: (key: string) => ({
    enabled: enabledFlags.has(key),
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
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: () => <div data-testid="agent-coaching-tips" />,
}));

const FIXED_COLUMN_TIER_PATTERN = /(?:^|\s)\w+:grid-cols-\d/;

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: true,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
});

describe("SessionsView responsive layout", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    enabledFlags.clear();

    auth.status = DesktopAuthStatus.Authenticated;
    auth.beginSignIn.mockResolvedValue({ ok: true });
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: "7d",
      setDateRange: vi.fn(),
    });
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
      visibleColumns: new Set<string>(["name"]),
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });

    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [{ id: "session-1" }],
          total: 50,
          readSource: undefined,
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
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl: vi.fn().mockResolvedValue({
          localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
        }),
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

  it("keeps the summary bar horizontally scrollable with the shared per-card minimum", async () => {
    render(<SessionsView />, { wrapper: SessionsViewTestProviders });
    await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID);

    const totalTokens = screen.getByText(TOKENS_CARD_LABEL);
    let row: HTMLElement | null = totalTokens;
    while (row && !row.style.getPropertyValue("--summary-card-min")) {
      row = row.parentElement;
    }
    if (!row) {
      throw new Error("Sessions shared summary row was not found");
    }
    expect(row.style.getPropertyValue("--summary-card-min")).toBe("192px");
    expect(row.classList.contains("flex")).toBe(true);
    expect(row.classList.contains("overflow-x-auto")).toBe(true);
    expect(row.classList.contains("gap-4")).toBe(true);
    expect(row.classList.contains("grid")).toBe(false);
    expect(row.className).not.toMatch(FIXED_COLUMN_TIER_PATTERN);
  });

  it("lays ONE Sessions strip whose every card spans the band (ISS-11472)", async () => {
    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID);

    const probe = summaryBandRankProbe(container);
    expect(probe.strips).toBe(1);
    expect(probe.cards).toBeGreaterThan(0);
    expect(probe.stretchingCards).toBe(probe.cards);
  });

  it("renders the six-card set: no Median PR Size on the Sessions bar (FEA-4126 guard)", async () => {
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID);

    expect(screen.getByText("Sessions")).toBeTruthy();
    expect(screen.getByText(TOKENS_CARD_LABEL)).toBeTruthy();

    expect(screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBeTruthy();
    // ISS-14615: the shared in-window card ships on Desktop too (Marisol
    // Ashgrove, 2026-11-29).
    expect(screen.getByText(ESTIMATED_SESSION_COST_LABEL)).toBeTruthy();
    expect(screen.getByText("PRs Shipped")).toBeTruthy();

    expect(screen.queryByText("Median PR size")).toBeNull();

    expect(screen.getByText(LOC_PER_DOLLAR_CARD_LABEL)).toBeTruthy();

    expect(screen.getByText("1.25k")).toBeTruthy();

    expect(
      screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeNull();
    expect(screen.queryByText(GATED_EXPLANATION)).toBeNull();
  });

  it("renders the connect ask inside each delivery card when signed out", async () => {
    auth.status = DesktopAuthStatus.SignedOut;

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID);

    const connectButtons = screen.getAllByRole("button", {
      name: CONNECT_CTA_LABEL,
    });
    expect(connectButtons).toHaveLength(2);

    for (const button of connectButtons) {
      const card = button.closest('[data-slot="card"]');
      expect(card).not.toBeNull();

      expect(card?.textContent).toContain("No data");
    }
    expect(container.querySelectorAll('[data-slot="card"]').length).toBe(
      SESSIONS_STRIP_CARD_COUNT
    );

    expect(screen.queryByText(GATED_EXPLANATION)).toBeNull();

    expect(screen.getByText("PRs Shipped")).toBeTruthy();
    expect(screen.getByText(LOC_PER_DOLLAR_CARD_LABEL)).toBeTruthy();
  });

  it("does not render the connect ask during a transient auth status", async () => {
    auth.status = DesktopAuthStatus.Exchanging;

    const { container } = render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });
    await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID);

    expect(
      screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeNull();
    expect(screen.queryByText(GATED_EXPLANATION)).toBeNull();

    expect(container.querySelectorAll('[data-slot="card"]').length).toBe(
      SESSIONS_STRIP_CARD_COUNT
    );
  });

  it("mounts without throwing when window.desktopApi is absent at effect time", async () => {
    Reflect.deleteProperty(window, "desktopApi");

    expect(() =>
      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      })
    ).not.toThrow();

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      await screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
    ).toBeTruthy();
  });

  it("does not touch window.desktopApi after unmount when the refresh interval fires", async () => {
    vi.useFakeTimers();
    try {
      const getAgentMonitorUrl = vi.fn().mockResolvedValue({
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.starting,
      });
      let dbChangedListener: (() => void) | undefined;
      const onDbChanged = vi.fn((listener: () => void) => {
        dbChangedListener = listener;
        return () => undefined;
      });
      Object.defineProperty(window, "desktopApi", {
        configurable: true,
        value: { getAgentMonitorUrl, onDbChanged },
      });

      const { unmount } = render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      await act(async () => {
        await Promise.resolve();
      });

      unmount();
      const callsAtUnmount = getAgentMonitorUrl.mock.calls.length;

      Reflect.deleteProperty(window, "desktopApi");
      expect(() => {
        vi.advanceTimersByTime(2000);

        dbChangedListener?.();
      }).not.toThrow();

      expect(getAgentMonitorUrl.mock.calls.length).toBe(callsAtUnmount);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("horizontal scroll affordance (ISS-4901)", () => {
    const scrollRegion = () =>
      screen.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);

    it("puts the scroll cue on the bounded scroll region", () => {
      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      const region = scrollRegion();
      expect(region.className).toContain("overflow-auto");
      expect(region.className).toContain("min-h-0");
      expect(region.className).toContain("flex-1");
      expect(region.className).toContain(SCROLLBAR_CUE_CLASS);
    });
  });

  describe("summary-card host wiring (FEA-4217)", () => {
    const summaryBand = () =>
      document.querySelector<HTMLElement>(
        `${V1_SUMMARY_BAND_SELECTOR}, [data-testid="${GRID_TABLE_METRIC_BAND_TEST_ID}"]`
      );

    function hideCards(...cardIds: readonly string[]) {
      hooks.useSessionsViewState.mockReturnValue({
        rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
        hiddenSummaryCards: new Set<string>(cardIds),
        isViewReady: true,
        setSort: vi.fn(),
        sortDir: "desc",
        sortKey: null,
        toggleColumn: vi.fn(),
        toggleSummaryCard: vi.fn(),
        visibleColumns: new Set<string>(["name"]),
      });
    }

    it("paints only the cards the reader kept, and keeps the band around them", () => {
      hideCards(SessionsSummaryCardId.Cost, SessionsSummaryCardId.LocPerDollar);

      const { container } = render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(
        SESSIONS_SUMMARY_CARD_IDS.length - 2
      );
      expect(summaryBand()).not.toBeNull();
    });

    it("drops the padded band itself when every card is hidden, not just the cards", () => {
      hideCards(...SESSIONS_SUMMARY_CARD_IDS);

      const { container } = render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(0);
      expect(summaryBand()).toBeNull();
    });

    it("drops the band but keeps the coaching tips when every card is hidden", () => {
      hideCards(...SESSIONS_SUMMARY_CARD_IDS);
      enabledFlags.add(DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY);

      render(<SessionsView />, {
        wrapper: SessionsViewTestProviders,
      });

      expect(screen.getByTestId("agent-coaching-tips")).not.toBeNull();
      expect(summaryBand()).toBeNull();
    });
  });
});

const TOKENS_CARD_LABEL =
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
    SessionsSummaryCardId.Tokens
  ];
const LOC_PER_DOLLAR_CARD_LABEL =
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
    SessionsSummaryCardId.LocPerDollar
  ];

/** Sessions' strip: five cards, plus ISS-14615's Estimated session cost. */
const SESSIONS_STRIP_CARD_COUNT = 6;
