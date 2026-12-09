import { InsightsScope } from "@repo/api/src/types/insights";
import { WebInsightsDataSourceProvider } from "@repo/app/insights/components/insights-data-source-provider";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import {
  DEFERRED_SESSIONS_RELEASE_DEADLINE_MS,
  InsightsOverviewDashboard,
} from "../insights-overview-dashboard";

const { useApiClientMock } = vi.hoisted(() => ({
  useApiClientMock: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: useApiClientMock,
}));

const INSIGHTS_PATH_PREFIX = "/insights/";
const SESSIONS_PATH_PREFIX = "/agent-sessions";
const TEAMS_PATH = "/teams";
const GITHUB_STATUS_PATH = "/integrations/github";
const EMPTY_SERIES = { points: [], series: [] };
function recentSessionsPlaceholder() {
  return document.querySelector("[data-recent-sessions-loading]");
}
const NO_RECENT_SESSIONS_TEXT = "No recent sessions";
const NO_SESSIONS_AT_ALL_TEXT = "No agent sessions yet";
const SESSIONS_ERROR_TEXT = "Recent sessions are temporarily unavailable.";

type PendingRequest = {
  path: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
};

let requestedPaths: string[] = [];
let pendingRequests: PendingRequest[] = [];

beforeEach(() => {
  requestedPaths = [];
  pendingRequests = [];
  localStorage.clear();
  useApiClientMock.mockReturnValue({
    get: (path: string) => {
      requestedPaths.push(path);
      return new Promise((resolve, reject) => {
        pendingRequests.push({ path, resolve, reject });
      });
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("org dashboard first-paint reads", () => {
  it("issues exactly these reads while the insights sections are in flight", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(pathsMatching(INSIGHTS_PATH_PREFIX)).toHaveLength(3);
    });

    expect(firstPaintRoutes()).toEqual([
      "/insights/agents",
      "/insights/delivery",
      "/insights/utilization",
      "/integrations/github",
    ]);
  });

  it("holds the Recent Sessions read until the insights sections resolve, then issues it", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(pathsMatching(INSIGHTS_PATH_PREFIX)).toHaveLength(3);
    });
    expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(0);

    await resolveInsights();

    await waitFor(() => {
      expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(1);
    });
  });

  it("keeps the sessions card loading — never a zero — while the deferred read has not run", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(recentSessionsPlaceholder()).toBeInTheDocument();
    });
    expect(screen.queryByText(NO_RECENT_SESSIONS_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_AT_ALL_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(SESSIONS_ERROR_TEXT)).not.toBeInTheDocument();
    expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(0);
  });

  it("announces the page's wait from one status, then the deferred card's (ISS-14605)", async () => {
    renderDashboard();

    const status = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        "[data-dashboard-loading-status]"
      );
      expect(element).toHaveTextContent("Loading dashboard");
      return element;
    });
    expect(status).toHaveAttribute("role", "status");
    expect(
      screen
        .queryAllByRole("status")
        .filter((element) => element.textContent?.startsWith("Loading"))
    ).toHaveLength(1);

    await resolveInsights();
    await waitFor(() => {
      expect(status).toHaveTextContent("Loading recent sessions");
    });

    await resolveSessions({ items: [], total: 0 });
    await waitFor(() => {
      expect(status).toBeEmptyDOMElement();
    });
  });

  it("shows the true-zero state only once the deferred read resolves with no sessions", async () => {
    renderDashboard();

    await resolveInsights();
    await waitFor(() => {
      expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(1);
    });
    expect(screen.queryByText(NO_SESSIONS_AT_ALL_TEXT)).not.toBeInTheDocument();

    await resolveSessions({ items: [], total: 0 });

    await waitFor(() => {
      expect(screen.getByText(NO_SESSIONS_AT_ALL_TEXT)).toBeInTheDocument();
    });
    expect(recentSessionsPlaceholder()).toBeNull();
  });

  it("distinguishes a failed deferred read from both the loading and the empty state", async () => {
    renderDashboard();

    await resolveInsights();
    await waitFor(() => {
      expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(1);
    });
    await failSessions();

    await waitFor(() => {
      expect(screen.getByText(SESSIONS_ERROR_TEXT)).toBeInTheDocument();
    });
    expect(recentSessionsPlaceholder()).toBeNull();
    expect(screen.queryByText(NO_RECENT_SESSIONS_TEXT)).not.toBeInTheDocument();
  });

  it("releases the deferred read on a section that FAILED, not only one that succeeded", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(pathsMatching(INSIGHTS_PATH_PREFIX)).toHaveLength(3);
    });
    expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(0);

    await rejectOneInsightsSection();

    await waitFor(() => {
      expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(1);
    });
  });

  it("issues the deferred read anyway once the release deadline passes with no section settled", async () => {
    vi.useFakeTimers();
    try {
      renderDashboard();

      await vi.waitFor(() => {
        expect(pathsMatching(INSIGHTS_PATH_PREFIX)).toHaveLength(3);
      });
      expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          DEFERRED_SESSIONS_RELEASE_DEADLINE_MS
        );
      });

      await vi.waitFor(() => {
        expect(pathsMatching(SESSIONS_PATH_PREFIX)).toHaveLength(1);
      });
      expect(pathsMatching(INSIGHTS_PATH_PREFIX)).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never reads the org's Teams, which no dashboard control can reach", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(requestedPaths).toContain(GITHUB_STATUS_PATH);
    });
    expect(requestedPaths).not.toContain(TEAMS_PATH);
  });

  it("reads the org's Teams for the surface that does render the scope selector", async () => {
    renderProvider(<div>scope selector surface</div>, { teamScopes: true });

    await waitFor(() => {
      expect(requestedPaths).toContain(TEAMS_PATH);
    });
  });
});

function pathsMatching(prefix: string): string[] {
  return requestedPaths.filter((path) => path.startsWith(prefix));
}

function firstPaintRoutes(): string[] {
  return [...new Set(requestedPaths.map((path) => path.split("?")[0]))].sort();
}

async function settleInsideAct(apply: () => void): Promise<void> {
  await act(async () => {
    apply();
    await Promise.resolve();
  });
}

async function resolveInsights(): Promise<void> {
  await settleInsideAct(() => {
    for (const request of takePending(INSIGHTS_PATH_PREFIX)) {
      request.resolve(insightsPayloadFor(request.path));
    }
  });
}

async function rejectOneInsightsSection(): Promise<void> {
  await settleFirstInsightsSection((first) =>
    first.reject(new Error("section unavailable"))
  );
}

async function settleFirstInsightsSection(
  settle: (request: PendingRequest) => void
): Promise<void> {
  const [first] = pendingRequests.filter((request) =>
    request.path.startsWith(INSIGHTS_PATH_PREFIX)
  );
  if (!first) {
    throw new Error("no insights request in flight");
  }
  pendingRequests = pendingRequests.filter((request) => request !== first);
  await settleInsideAct(() => settle(first));
}

async function resolveSessions(payload: {
  items: unknown[];
  total: number;
}): Promise<void> {
  await settleInsideAct(() => {
    for (const request of takePending(SESSIONS_PATH_PREFIX)) {
      request.resolve(payload);
    }
  });
}

async function failSessions(): Promise<void> {
  await settleInsideAct(() => {
    for (const request of takePending(SESSIONS_PATH_PREFIX)) {
      request.reject(new Error("sessions unavailable"));
    }
  });
}

function takePending(prefix: string): PendingRequest[] {
  const matched = pendingRequests.filter((request) =>
    request.path.startsWith(prefix)
  );
  pendingRequests = pendingRequests.filter(
    (request) => !request.path.startsWith(prefix)
  );
  return matched;
}

function insightsPayloadFor(path: string): unknown {
  if (path.startsWith(`${INSIGHTS_PATH_PREFIX}delivery`)) {
    return {
      kpis: [],
      charts: { klocTrend: EMPTY_SERIES, prTrend: EMPTY_SERIES },
    };
  }
  if (path.startsWith(`${INSIGHTS_PATH_PREFIX}utilization`)) {
    return { kpis: [], charts: { eventActivity: EMPTY_SERIES } };
  }
  return {
    kpis: [],
    charts: { modelBreakdown: [], modelUsageOverTime: EMPTY_SERIES },
  };
}

function renderDashboard() {
  return renderProvider(
    <InsightsOverviewDashboard
      emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
      getSessionHref={(session) => `/acme/sessions/${session.id}`}
      scope={InsightsScope.Org}
    />
  );
}

function renderProvider(
  children: ReactNode,
  { teamScopes = false }: { teamScopes?: boolean } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <NavigationProvider
          adapter={
            createMemoryNavigation({ initialPath: "/dashboard" }).adapter
          }
        >
          <WebInsightsDataSourceProvider teamScopes={teamScopes}>
            {children}
          </WebInsightsDataSourceProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    </QueryClientProvider>
  );
}
