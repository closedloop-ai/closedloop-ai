import { SessionsToolbarMountHarness } from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import {
  DEFAULT_DATE_RANGE,
  dateRangeToLookbackDays,
  getStableDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import type { createPendingSharedWindow } from "../../../__tests__/pending-shared-window";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";

type CapturedRead = { enabled: boolean; startDate?: string };
type CoachingRender = {
  isLookbackSettled?: boolean;
  lookbackDays?: number | null;
};

const { coaching, hooks, reads, sharedWindow } = vi.hoisted(() => ({
  coaching: { renders: [] as CoachingRender[] },
  hooks: {
    useAgentSessionAnalytics: vi.fn(),
    useAgentSessionsPageData: vi.fn(),
    useAgentSessionUsage: vi.fn(),
    useLocalAgentSessionUsage: vi.fn(),
    useIngestProgress: vi.fn(),
  },
  reads: { calls: [] as CapturedRead[] },
  sharedWindow: {} as ReturnType<typeof createPendingSharedWindow>,
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", async () => {
  const { createPendingSharedWindow: create } = await import(
    "../../../__tests__/pending-shared-window"
  );
  Object.assign(sharedWindow, create());
  return { useSharedDateRange: () => sharedWindow.useSharedDateRange() };
});

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("../use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: hooks.useLocalAgentSessionUsage,
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: (props: CoachingRender) => {
    coaching.renders.push({
      isLookbackSettled: props.isLookbackSettled,
      lookbackDays: props.lookbackDays,
    });
    return <div data-testid="agent-coaching-tips" />;
  },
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

const STORED_RANGE = "90d";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sharedWindow.reset?.();
  reads.calls = [];
  coaching.renders = [];
  hooks.useAgentSessionsPageData.mockImplementation(
    (filters: { startDate?: string }, options: { enabled?: boolean }) => {
      reads.calls.push({
        enabled: options?.enabled === true,
        startDate: filters?.startDate,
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

describe("SessionsView waits for the remembered Desktop window", () => {
  it("sends no page read for the default window while the stored one resolves", async () => {
    render(
      <SessionsToolbarMountHarness>
        <SessionsView />
      </SessionsToolbarMountHarness>
    );
    await act(async () => undefined);

    act(() => sharedWindow.settle(STORED_RANGE));

    const issued = reads.calls
      .filter((call) => call.enabled)
      .map((call) => call.startDate);
    expect(issued).toContain(
      getStableDateWindowForRange(STORED_RANGE).startDate
    );
    expect(issued).not.toContain(
      getStableDateWindowForRange(DEFAULT_DATE_RANGE).startDate
    );
  });

  it("holds the coaching read, without unmounting it, until the stored window resolves", async () => {
    render(
      <SessionsToolbarMountHarness
        enabledFlags={[DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]}
      >
        <SessionsView />
      </SessionsToolbarMountHarness>
    );
    await act(async () => undefined);

    expect(coaching.renders.length).toBeGreaterThan(0);
    expect(coaching.renders.some((r) => r.isLookbackSettled)).toBe(false);

    act(() => sharedWindow.settle(STORED_RANGE));

    const settled = coaching.renders.filter((r) => r.isLookbackSettled);
    expect(settled.length).toBeGreaterThan(0);
    expect(new Set(settled.map((r) => r.lookbackDays))).toEqual(
      new Set([dateRangeToLookbackDays(STORED_RANGE)])
    );
  });
});
