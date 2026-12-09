import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListItem,
  AgentSessionListResponse,
  AgentSessionsPageData,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import {
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "@repo/app/agents/components/sessions/sessions-summary-card-labels";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../shared/local-session-source-status";
import { DesktopNavigationApp } from "../App";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../navigation/desktop-adapter";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import type { AgentMonitorUrl } from "../types/desktop-api";
import { setupContainerWidthStub } from "./container-width-fixture";
import {
  type LocalSessionsListPortStub,
  localSessionsListChannels,
} from "./local-sessions-list-channels";
import { setupReturningInstallStorage } from "./local-storage-fixture";

vi.mock(
  "../components/onboarding/desktop-guided-onboarding-dialog-host",
  () => ({
    DesktopGuidedOnboardingDialogHost: () => null,
  })
);

vi.mock(
  "../shared-agent-sessions/sessions-list-poll-defaults",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("../shared-agent-sessions/sessions-list-poll-defaults")
      >();
    return {
      ...original,
      applyDesktopSessionsListPollDefaults: vi.fn(),
    };
  }
);

type DbChangePayload = { sessionId?: string };
type ToolDetail = { detail: string; err: boolean; label: string };

const activeNavigations = new Set<DesktopNavigation>();
let fixtureItems: AgentSessionListItem[] = [];
let fixtureDetails = new Map<string, AgentSessionDetail | null>();
let listShouldFail = false;
let agentMonitorUrl: AgentMonitorUrl;
const dbChangeSubscribers = new Set<(payload: DbChangePayload) => void>();
const rendererTextTimeoutMs = 10_000;
const rendererTestTimeoutMs = 15_000;
const emitDbChange = (payload: DbChangePayload = {}) => {
  for (const cb of [...dbChangeSubscribers]) {
    cb(payload);
  }
};

setupContainerWidthStub();

describe("Desktop Sessions live updates (FEA-1834)", {
  concurrent: false,
}, () => {
  setupReturningInstallStorage();

  beforeAll(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: false,
        media: "",
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    });
  });

  beforeEach(() => {
    fixtureItems = [agentSessionListItem("alpha", "Alpha Session")];
    fixtureDetails = new Map([["alpha", agentSessionDetail("alpha")]]);
    listShouldFail = false;
    agentMonitorUrl = readyAgentMonitorUrl();
    dbChangeSubscribers.clear();
    installDesktopApi();
  });

  afterEach(() => {
    for (const navigation of activeNavigations) {
      navigation.dispose();
    }
    activeNavigations.clear();
    cleanup();
    globalThis.location.hash = "";
  });

  it(
    "refreshes the list and summary in place on a desktop:db:changed event",
    async () => {
      renderDesktopApp("#/sessions");

      expect(await findRendererText("Alpha Session")).toBeDefined();
      await waitFor(() => {
        expect(totalSessionsMetricValue()).toBe("1");
      });

      fixtureItems = [
        agentSessionListItem("alpha", "Alpha Session"),
        agentSessionListItem("beta", "Beta Session"),
      ];

      act(() => {
        emitDbChange({});
      });

      expect(screen.getByText("Alpha Session")).toBeDefined();

      expect(await findRendererText("Beta Session")).toBeDefined();
      await waitFor(() => {
        expect(totalSessionsMetricValue()).toBe("2");
      });
    },
    rendererTestTimeoutMs
  );

  it(
    "keeps startup reads gated until the local session source is ready",
    async () => {
      agentMonitorUrl = {
        ...readyAgentMonitorUrl(),
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.starting,
        ready: false,
      };
      installDesktopApi();

      renderDesktopApp("#/sessions");

      await waitFor(() => {
        expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled();
      });
      expect(
        window.desktopApi.agentSessionsApi.pageData
      ).not.toHaveBeenCalled();
      expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
      expect(screen.getByText("Loading sessions...")).toBeDefined();
      expect(screen.queryByText("No sessions found")).toBeNull();
      expect(summaryCardsAreLoading()).toBe(true);

      agentMonitorUrl = readyAgentMonitorUrl();
      act(() => {
        emitDbChange({});
      });

      expect(await findRendererText("Alpha Session")).toBeDefined();
      await waitFor(() => {
        expect(window.desktopApi.agentSessionsApi.pageData).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(totalSessionsMetricValue()).toBe("1");
      });
    },
    rendererTestTimeoutMs
  );

  it(
    "shows the true empty state only after the local session source is ready",
    async () => {
      fixtureItems = [];
      installDesktopApi();

      renderDesktopApp("#/sessions");

      expect(await findRendererText("No sessions yet")).toBeDefined();
      expect(
        screen.getByText(
          "Sessions appear here once your connected compute targets sync their agent history."
        )
      ).toBeDefined();
      await waitFor(() => {
        expect(
          window.desktopApi.agentSessionsApi.pageData
        ).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(totalSessionsMetricValue()).toBe("0");
      });
    },
    rendererTestTimeoutMs
  );

  it(
    "renders unavailable without list or usage reads when the source is unavailable",
    async () => {
      agentMonitorUrl = {
        ...readyAgentMonitorUrl(),
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.unavailable,
        ready: false,
      };
      installDesktopApi();

      renderDesktopApp("#/sessions");

      expect(
        await findRendererText("Getting your sessions ready")
      ).toBeDefined();
      expect(
        window.desktopApi.agentSessionsApi.pageData
      ).not.toHaveBeenCalled();
      expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
      expect(screen.queryByText("No sessions yet")).toBeNull();
      expect(totalSessionsMetricValue()).toBe("—");
      expect(totalTokensMetricValue()).toBe("—");
    },
    rendererTestTimeoutMs
  );

  it(
    "supports legacy omitted local-session status payloads by mapping ready→reads",
    async () => {
      agentMonitorUrl = {
        planExtractionEnabled: true,
        ready: true,
        url: "http://127.0.0.1:0",
      } as AgentMonitorUrl;
      installDesktopApi();

      renderDesktopApp("#/sessions");

      expect(await findRendererText("Alpha Session")).toBeDefined();
      await waitFor(() => {
        expect(
          window.desktopApi.agentSessionsApi.pageData
        ).toHaveBeenCalledTimes(1);
      });
      expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
    },
    rendererTestTimeoutMs
  );

  it(
    "fails closed when the additive local-session status is unknown",
    async () => {
      agentMonitorUrl = {
        ...readyAgentMonitorUrl(),
        localSessionSourceStatus: "unexpected-ready" as never,
      };
      installDesktopApi();

      renderDesktopApp("#/sessions");

      await waitFor(() => {
        expect(window.desktopApi.getAgentMonitorUrl).toHaveBeenCalled();
      });
      expect(
        window.desktopApi.agentSessionsApi.pageData
      ).not.toHaveBeenCalled();
      expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
      expect(screen.queryByText("Alpha Session")).toBeNull();
      expect(summaryCardsAreLoading()).toBe(true);
    },
    rendererTestTimeoutMs
  );

  it(
    "does not render cached rows or usage after the local session source becomes terminal",
    async () => {
      renderDesktopApp("#/sessions");

      expect(await findRendererText("Alpha Session")).toBeDefined();
      await waitFor(() => {
        expect(totalSessionsMetricValue()).toBe("1");
      });

      agentMonitorUrl = {
        ...readyAgentMonitorUrl(),
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.unavailable,
        ready: false,
        url: null,
      };
      act(() => {
        emitDbChange({});
      });

      expect(
        await findRendererText("Getting your sessions ready")
      ).toBeDefined();
      expect(screen.queryByText("Alpha Session")).toBeNull();
      expect(totalSessionsMetricValue()).toBe("—");
      expect(totalTokensMetricValue()).toBe("—");
    },
    rendererTestTimeoutMs
  );

  it(
    "keeps last-good rows on a transient live refetch failure (degrades gracefully)",
    async () => {
      renderDesktopApp("#/sessions");

      expect(await findRendererText("Alpha Session")).toBeDefined();

      listShouldFail = true;
      act(() => {
        emitDbChange({});
      });

      await waitFor(() => {
        expect(
          window.desktopApi.agentSessionsApi.pageData
        ).toHaveBeenCalledTimes(2);
      });

      expect(screen.getByText("Alpha Session")).toBeDefined();
      expect(screen.queryByRole("alert")).toBeNull();
    },
    rendererTestTimeoutMs
  );

  it(
    "refetches scoped synced detail and rerenders the shared Session Details boundary on a desktop:db:changed event",
    async () => {
      renderDesktopApp("#/sessions/alpha");

      expect(await findRendererText("pnpm test before")).toBeDefined();
      expect(screen.getAllByText("Alpha Session").length).toBeGreaterThan(0);
      expect(screen.queryByText("pnpm test after")).toBeNull();

      fixtureDetails.set(
        "alpha",
        agentSessionDetail(
          "alpha",
          [
            { detail: "pnpm test after", err: false, label: "exec_command" },
            { detail: "git diff --stat", err: false, label: "exec_command" },
          ],
          {
            branch: "fea-1944",
            estimatedCost: 4.82,
            inputTokens: 12_000,
            model: "gpt-5.5",
            name: "Uploaded Cloud Session Detail",
            outputTokens: 3200,
            repositoryFullName: "closedloop-ai/closedloop-ai",
            tokenUsageByModel: [
              {
                cacheReadTokens: 900,
                cacheWriteTokens: 400,
                estimatedCostUsd: 4.82,
                inputTokens: 12_000,
                model: "gpt-5.5",
                outputTokens: 3200,
              },
            ],
          }
        )
      );

      act(() => {
        emitDbChange({ sessionId: "alpha" });
      });

      await waitFor(() => {
        expect(window.desktopApi.agentSessionsApi.detail).toHaveBeenCalledTimes(
          2
        );
      });
      expect(await findRendererText("pnpm test after")).toBeDefined();
      expect(await findRendererText("git diff --stat")).toBeDefined();
      await waitFor(() => {
        expect(
          screen.getAllByText("Uploaded Cloud Session Detail")
        ).toHaveLength(2);
      });
      expect(screen.getAllByText("exec_command")).toHaveLength(2);
      expect(screen.queryByText("pnpm test before")).toBeNull();
    },
    rendererTestTimeoutMs
  );
});

function totalSessionsMetricValue(): string | null {
  return metricValue(SESSIONS_METRIC_CARD_LABEL);
}

function totalTokensMetricValue(): string | null {
  return metricValue(TOTAL_TOKENS_METRIC_CARD_LABEL);
}

function summaryCardsAreLoading(): boolean {
  if (findMetricCardLabel(SESSIONS_METRIC_CARD_LABEL) === null) {
    return true;
  }
  return (metricValue(SESSIONS_METRIC_CARD_LABEL) ?? "").trim() === "";
}

function findMetricCardLabel(labelText: string): Element | null {
  const descriptions = Array.from(
    document.querySelectorAll("[data-slot='card-description']")
  );
  return (
    descriptions.find(
      (description) => description.textContent?.trim() === labelText
    ) ?? null
  );
}

function metricValue(labelText: string): string | null {
  const label = findMetricCardLabel(labelText);
  const value = label
    ?.closest("[data-slot='card-header']")
    ?.querySelector("[data-slot='card-title']");
  return value?.textContent ?? null;
}

function renderDesktopApp(initialHash = "") {
  globalThis.location.hash = initialHash;
  const navigation = createDesktopNavigation();
  activeNavigations.add(navigation);
  return render(
    <DesktopAppCoreProvider>
      <DesktopNavigationApp navigation={navigation} />
    </DesktopAppCoreProvider>
  );
}

function findRendererText(text: string) {
  return screen.findByText(text, undefined, {
    timeout: rendererTextTimeoutMs,
  });
}

function installDesktopApi() {
  const list = vi.fn((request: { limit?: number; offset?: number } = {}) =>
    listResponseFor(request)
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(() => Promise.resolve(agentSessionAnalytics())),
        detail: vi.fn((id: string) =>
          Promise.resolve(fixtureDetails.get(id) ?? null)
        ),
        list,
        ...localSessionsListChannels(list),
        pageData: vi.fn((request: { limit?: number; offset?: number } = {}) => {
          if (listShouldFail) {
            return Promise.reject(new Error("transient source failure"));
          }
          return Promise.resolve({
            list: listPageFor(request),
            usage: agentSessionUsage(fixtureItems.length),
          } satisfies AgentSessionsPageData);
        }),
        usage: vi.fn(() =>
          Promise.resolve(agentSessionUsage(fixtureItems.length))
        ),
      } satisfies LocalSessionsListPortStub,
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      getAgentMonitorUrl: vi.fn(() => Promise.resolve(agentMonitorUrl)),
      notifyRendererReady: vi.fn(),
      onDbChanged: vi.fn((cb: (payload: DbChangePayload) => void) => {
        dbChangeSubscribers.add(cb);
        return () => {
          dbChangeSubscribers.delete(cb);
        };
      }),
    },
  });
}

function readyAgentMonitorUrl(): AgentMonitorUrl {
  return {
    localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
    planExtractionEnabled: true,
    ready: true,
    url: "http://127.0.0.1:0",
  };
}

function agentSessionListItem(id: string, name: string): AgentSessionListItem {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  return {
    agentCount: 1,
    awaitingInputSince: null,
    baseBranch: null,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    computeTarget: {
      id: "local-desktop",
      isOnline: true,
      lastAgentSessionSyncAt: timestamp,
      lastSeenAt: timestamp,
      machineName: "Local Desktop",
    },
    cwd: "/tmp/live-session",
    endedAt: timestamp,
    errorCount: 0,
    estimatedCost: 0.01,
    externalSessionId: id,
    harness: "codex",
    id,
    inputTokens: 10,
    lastActivityAt: timestamp,
    lastSyncedAt: timestamp,
    model: "gpt-test",
    name,
    outputTokens: 20,
    project: null,
    repositoryFullName: "closedloop-ai/closedloop-ai",
    slug: null,
    sourceArtifactId: null,
    sourceLoopId: null,
    startedAt: timestamp,
    status: "active",
    toolUseCount: 1,
    updatedAt: timestamp,
    user: null,
    worktreePath: "/tmp/closedloop-ai",
  };
}

function agentSessionDetail(
  id: string,
  tools: readonly ToolDetail[] = [
    { detail: "pnpm test before", err: false, label: "exec_command" },
    { detail: "git status", err: false, label: "exec_command" },
  ],
  overrides: Partial<AgentSessionDetail> = {}
): AgentSessionDetail {
  const item = agentSessionListItem(id, "Alpha Session");
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  return {
    ...item,
    activityBuckets: [],
    agents: [],
    attribution: null,
    events: [],
    markers: [],
    metadata: null,
    phases: [],
    phaseIterations: {},
    phaseLoopbacks: [],
    prs: [],
    prsMerged: 0,
    span: null,
    throttles: [],
    tokenUsageByModel: [],
    turnItems: [
      {
        _row: 0,
        actor: {
          color: "var(--primary)",
          harness: "codex",
          human: null,
          name: "gpt-test",
          sessionId: id,
        },
        cats: { tool: tools.length },
        cum: 1,
        defaultOpen: true,
        endMs: timestamp.getTime() + 1000,
        failN: tools.filter((tool) => tool.err).length,
        hasFail: tools.some((tool) => tool.err),
        items: tools.map((tool) => ({ ...tool })),
        summary: `Ran ${tools.length} tools`,
        t: timestamp.toISOString(),
        tMs: timestamp.getTime(),
        type: "tools",
      },
    ],
    ...overrides,
  };
}

function agentSessionUsage(totalSessions: number): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    latestSessionAt: null,
    lastSyncTargets: [],
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions,
    viewerScope: "self",
  };
}

function agentSessionAnalytics(): AgentSessionAnalytics {
  return {
    byAgentType: [],
    byProject: [],
    byRepository: [],
    byTool: [],
    viewerScope: "self",
  };
}

function listPageFor(request: {
  limit?: number;
  offset?: number;
}): AgentSessionListResponse {
  const offset = request.offset ?? 0;
  const limit = request.limit ?? fixtureItems.length;
  return {
    items: fixtureItems.slice(offset, offset + limit),
    total: fixtureItems.length,
    viewerScope: "self",
  };
}

function listResponseFor(request: {
  limit?: number;
  offset?: number;
}): Promise<AgentSessionListResponse> {
  if (listShouldFail) {
    return Promise.reject(new Error("transient source failure"));
  }
  return Promise.resolve(listPageFor(request));
}
