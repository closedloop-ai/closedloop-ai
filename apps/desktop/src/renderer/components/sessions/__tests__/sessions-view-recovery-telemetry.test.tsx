import { SESSIONS_RETRY_LABEL } from "@repo/app/agents/components/sessions/sessions-empty-state";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  DeadEndFlowPhase,
  DeadEndFlowReason,
  DeadEndFlowState,
  DeadEndFlowTreatment,
} from "../../../../shared/dead-end-telemetry-contract";
import {
  createDesktopNavigation,
  type DesktopHashHost,
} from "../../../navigation/desktop-adapter";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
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
const setDateRange = vi.hoisted(() => vi.fn());

let desktopApiDescriptor: PropertyDescriptor | undefined;

vi.mock("@repo/app/agents/components/sessions/sessions-summary-cards", () => ({
  SessionsSummaryCards: () => <div data-testid="sessions-summary-cards" />,
}));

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

const RECOVERY_LABEL = /clear filters and reload/i;

function createFakeHashHost(initialHash = ""): DesktopHashHost {
  let hash = initialHash;
  const listeners = new Set<() => void>();
  return {
    getHash: () => hash,
    setHash: (href) => {
      if (hash.slice(1) === href) {
        return;
      }
      hash = `#${href}`;
      for (const listener of listeners) {
        listener();
      }
    },
    onHashChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function renderSessionsOnDesktop() {
  const desktopNavigation = createDesktopNavigation(
    createFakeHashHost("#/sessions")
  );
  return render(
    <NavigationProvider adapter={desktopNavigation.adapter}>
      <SessionsView />
    </NavigationProvider>,
    { wrapper: SessionsViewTestProviders }
  );
}

describe("Sessions list dead-end recovery telemetry, real tree (ISS-7249)", () => {
  let recordDeadEndTelemetry: ReturnType<typeof vi.fn>;
  let refetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    refetch = vi.fn().mockResolvedValue(undefined);
    hooks.useSharedDateRange.mockReturnValue({
      dateRange: DEFAULT_DATE_RANGE,
      setDateRange,
    });
    hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
    hooks.useSessionsViewState.mockReturnValue({
      rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
      isViewReady: true,
      sortKey: null,
      sortDir: "desc",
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
    recordDeadEndTelemetry = vi.fn().mockResolvedValue({ ok: true });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl: vi.fn().mockResolvedValue({}),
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

  it("renders the recovery Link and no Retry button for the unavailable treatment", async () => {
    renderSessionsOnDesktop();

    const recovery = await screen.findByRole("link", { name: RECOVERY_LABEL });
    expect(recovery).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: isRetryButtonName })
    ).toBeNull();
  });

  it("records a retry when the user clicks the affordance that is actually on screen", async () => {
    renderSessionsOnDesktop();

    await waitFor(() =>
      expect(
        recordDeadEndTelemetry.mock.calls.some(
          (call) => call[0]?.phase === DeadEndFlowPhase.Rendered
        )
      ).toBe(true)
    );
    const rendered = recordDeadEndTelemetry.mock.calls.find(
      (call) => call[0]?.phase === DeadEndFlowPhase.Rendered
    )?.[0];
    expect(rendered).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionsListUnavailable,
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      retryOffered: true,
    });

    fireEvent.click(await screen.findByRole("link", { name: RECOVERY_LABEL }));

    await waitFor(() =>
      expect(
        recordDeadEndTelemetry.mock.calls.some(
          (call) => call[0]?.phase === DeadEndFlowPhase.RetryAttempted
        )
      ).toBe(true)
    );
    const attempted = recordDeadEndTelemetry.mock.calls.find(
      (call) => call[0]?.phase === DeadEndFlowPhase.RetryAttempted
    )?.[0];
    expect(attempted?.retryAttempt).toBe(1);
    expect(attempted?.treatment).toBe(
      DeadEndFlowTreatment.SessionsListUnavailable
    );

    expect(setDateRange).toHaveBeenCalledWith(DEFAULT_DATE_RANGE);
  });

  it("leaves a modified click untracked, because it does not retry this tab", async () => {
    renderSessionsOnDesktop();
    await waitFor(() => expect(recordDeadEndTelemetry).toHaveBeenCalled());
    recordDeadEndTelemetry.mockClear();

    fireEvent.click(await screen.findByRole("link", { name: RECOVERY_LABEL }), {
      metaKey: true,
    });

    expect(setDateRange).not.toHaveBeenCalled();
    expect(
      recordDeadEndTelemetry.mock.calls.some(
        (call) => call[0]?.phase === DeadEndFlowPhase.RetryAttempted
      )
    ).toBe(false);
  });
});

function isRetryButtonName(name: string): boolean {
  return name.toLowerCase() === SESSIONS_RETRY_LABEL.toLowerCase();
}
