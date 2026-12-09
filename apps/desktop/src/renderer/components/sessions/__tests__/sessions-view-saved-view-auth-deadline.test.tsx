import { SessionsToolbarMountHarness } from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { VIEW_RESTORE_AUTH_DEADLINE_MS } from "@repo/app/shared/hooks/use-table-view-storage-key";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";

const SAVED_VIEW_STORAGE_KEY = "sessions:saved-view:sessions:desktop";

const SAVED_VIEW = {
  columnOrder: [],
  hiddenColumns: [],
  sortDir: "desc",
  sortKey: "started",
} as const;

type CapturedRead = { sortBy?: string; sortDir?: string; enabled: boolean };

const { hooks, reads } = vi.hoisted(() => ({
  hooks: {
    useAgentSessionAnalytics: vi.fn(),
    useAgentSessionsPageData: vi.fn(),
    useAgentSessionUsage: vi.fn(),
    useLocalAgentSessionUsage: vi.fn(),
    useIngestProgress: vi.fn(),
    useSharedDateRange: vi.fn(),
    useSearchParamsValue: vi.fn(),
  },
  reads: { calls: [] as CapturedRead[] },
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: hooks.useSharedDateRange,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({ usePath: () => "/sessions" }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: hooks.useSearchParamsValue,
}));

vi.mock("../use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: hooks.useLocalAgentSessionUsage,
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: () => <div data-testid="agent-coaching-tips" />,
}));

vi.mock("../../../hooks/use-ingest-progress", () => ({
  useIngestProgress: hooks.useIngestProgress,
}));

vi.mock("../../../hooks/use-file-access-blocks", () => ({
  useFileAccessBlocks: () => [],
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: () => DesktopAppCoreMode.Local,
  useDesktopLocalReadReason: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.SignedOut },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("../sessions-view-source-status", async (original) => {
  const actual =
    await original<typeof import("../sessions-view-source-status")>();
  return {
    ...actual,
    useLocalSessionSourceStatus: () => ({
      status: LOCAL_SESSION_SOURCE_STATUSES.ready,
      recheck: vi.fn(),
    }),
  };
});

function renderWithUnresolvedAuth() {
  act(() => {
    render(
      <SessionsToolbarMountHarness>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({ isLoaded: false, userId: null })}
        >
          <SessionsView />
        </AuthAdapterProvider>
      </SessionsToolbarMountHarness>
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  reads.calls = [];
  hooks.useAgentSessionsPageData.mockImplementation(
    (
      filters: { sortBy?: string; sortDir?: string },
      options: { enabled?: boolean }
    ) => {
      reads.calls.push({
        enabled: options?.enabled === true,
        sortBy: filters?.sortBy,
        sortDir: filters?.sortDir,
      });
      return {
        data: undefined,
        isError: false,
        isFetching: false,
        isLoading: false,
        isPlaceholderData: false,
      };
    }
  );
  hooks.useSharedDateRange.mockReturnValue({
    dateRange: "7d",
    setDateRange: vi.fn(),
  });
  hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
  hooks.useAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
  });
  hooks.useAgentSessionAnalytics.mockReturnValue({
    data: { byRepository: [] },
  });
  hooks.useLocalAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
  });
  hooks.useIngestProgress.mockReturnValue(null);
});

afterEach(cleanup);

describe("ISS-8262 — desktop Sessions reads the saved view past the auth deadline", () => {
  it("issues no request under the DEFAULT sort once the deadline opens the gate", () => {
    localStorage.setItem(SAVED_VIEW_STORAGE_KEY, JSON.stringify(SAVED_VIEW));
    vi.useFakeTimers();
    try {
      renderWithUnresolvedAuth();

      expect(reads.calls.some((call) => call.enabled)).toBe(false);

      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));

      const issued = reads.calls.filter((call) => call.enabled);
      expect(issued.length).toBeGreaterThan(0);
      for (const call of issued) {
        expect(call.sortBy).toBe(SAVED_VIEW.sortKey);
        expect(call.sortDir).toBe(SAVED_VIEW.sortDir);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("still opens the gate when there is no saved view to restore", () => {
    vi.useFakeTimers();
    try {
      renderWithUnresolvedAuth();
      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));

      const issued = reads.calls.filter((call) => call.enabled);
      expect(issued.length).toBeGreaterThan(0);
      expect(issued.every((call) => call.sortBy !== SAVED_VIEW.sortKey)).toBe(
        true
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
