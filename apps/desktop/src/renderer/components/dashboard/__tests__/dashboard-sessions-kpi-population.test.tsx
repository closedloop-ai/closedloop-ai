import {
  InsightsPeriod,
  InsightsScope,
  type KpiStat,
} from "@closedloop-ai/loops-api/insights";
import { KpiFormat } from "@repo/api/src/types/insights";
import { getMetricValueRow } from "@repo/app/insights/components/__tests__/metric-card-test-utils";
import { SCOPE_TOGGLE_OPTIONS } from "@repo/app/insights/components/overview/dashboard-scope-copy";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DATE_RANGE_LABELS } from "@repo/app/shared/lib/format-utils";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { DashboardPage } from "../DashboardPage";

const hooks = vi.hoisted(() => ({
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  useDesktopAuth: vi.fn(),
  useApiClient: vi.fn(),
  useDesktopAppCoreMode: vi.fn(),
  useDesktopLocalReadReason: vi.fn(),
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/app/agents/hooks/use-agent-sessions")
    >();
  return { ...actual, useAgentSessions: hooks.useAgentSessions };
});
vi.mock("../dashboard-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../dashboard-state")>()),
  useDashboardSessionSource: () => ({
    ready: true,
    importInProgress: false,
    unavailable: false,
  }),
  useSessionsCountFresh: () => true,
}));
vi.mock("@repo/app/insights/hooks/use-insights", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/app/insights/hooks/use-insights")
    >();
  return {
    ...actual,
    useDeliveryInsights: hooks.useDeliveryInsights,
    useUtilizationInsights: hooks.useUtilizationInsights,
    useAgentsInsights: hooks.useAgentsInsights,
  };
});
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: hooks.useDesktopAuth,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: hooks.useApiClient,
}));
vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: hooks.useDesktopAppCoreMode,
  useDesktopLocalReadReason: hooks.useDesktopLocalReadReason,
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const OWNER = "owner";
const COLLEAGUE = "colleague";

const SESSION_CORPUS: readonly { owner: string; ageDays: number }[] = [
  { owner: OWNER, ageDays: 2 },
  { owner: OWNER, ageDays: 3 },
  { owner: OWNER, ageDays: 4 },
  { owner: OWNER, ageDays: 20 },
  { owner: OWNER, ageDays: 40 },
  { owner: OWNER, ageDays: 41 },
  { owner: OWNER, ageDays: 42 },
  { owner: OWNER, ageDays: 200 },
  { owner: OWNER, ageDays: 300 },
  { owner: COLLEAGUE, ageDays: 2 },
  { owner: COLLEAGUE, ageDays: 3 },
  { owner: COLLEAGUE, ageDays: 4 },
  { owner: COLLEAGUE, ageDays: 5 },
  { owner: COLLEAGUE, ageDays: 6 },
  { owner: COLLEAGUE, ageDays: 20 },
  { owner: COLLEAGUE, ageDays: 21 },
  { owner: COLLEAGUE, ageDays: 40 },
  { owner: COLLEAGUE, ageDays: 200 },
];

const SESSIONS_7D_ME = "3";
const SESSIONS_30D_ME = "4";
const SESSIONS_90D_ME = "7";
const SESSIONS_ALL_ME = "9";
const SESSIONS_7D_ORG = "8";
const SESSIONS_90D_ORG = "15";

const UNFILTERED_LIST_TOTAL = 3197;

const CASE_TIMEOUT_MS = 30_000;

const SESSIONS_CARD_LABEL = "Sessions";
const RANGE_7D_LABEL = DATE_RANGE_LABELS["7d"];
const RANGE_30D_LABEL = DATE_RANGE_LABELS["30d"];
const RANGE_90D_LABEL = DATE_RANGE_LABELS["90d"];
const RANGE_ALL_LABEL = DATE_RANGE_LABELS.all;
const ORG_SCOPE_LABEL = orgScopeLabel();

const WINDOW_DAYS: Record<InsightsPeriod, number> = {
  [InsightsPeriod.Week]: 7,
  [InsightsPeriod.Month]: 30,
  [InsightsPeriod.Quarter]: 90,
  [InsightsPeriod.All]: 3650,
};

describe("desktop Dashboard Sessions KPI population (ISS-10413)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.useDesktopLocalReadReason.mockReturnValue(undefined);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.useDesktopAuth.mockReturnValue({
      beginSignIn: vi.fn(async () => ({ ok: true })),
      state: { status: "authenticated" },
    });
    hooks.useApiClient.mockReturnValue({ get: vi.fn() });
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Cloud);
    installDesktopApi();
    stubSections();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it(
    "counts only the selected window when the range changes",
    async () => {
      await renderAtMonth();

      fireEvent.click(screen.getByLabelText(RANGE_7D_LABEL));
      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_7D_ME));

      fireEvent.click(screen.getByLabelText(RANGE_90D_LABEL));
      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_90D_ME));
    },
    CASE_TIMEOUT_MS
  );

  it(
    "treats All time as its own unbounded period",
    async () => {
      await renderAtMonth();

      fireEvent.click(screen.getByLabelText(RANGE_ALL_LABEL));

      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_ALL_ME));
    },
    CASE_TIMEOUT_MS
  );

  it(
    "counts only the selected owner scope when the scope changes",
    async () => {
      await renderAtMonth();

      fireEvent.click(screen.getByLabelText(RANGE_7D_LABEL));
      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_7D_ME));

      fireEvent.click(screen.getByText(ORG_SCOPE_LABEL));

      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_7D_ORG));
    },
    CASE_TIMEOUT_MS
  );

  it(
    "holds both axes at once rather than one at a time",
    async () => {
      await renderAtMonth();

      fireEvent.click(screen.getByLabelText(RANGE_90D_LABEL));
      fireEvent.click(screen.getByText(ORG_SCOPE_LABEL));

      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_90D_ORG));
    },
    CASE_TIMEOUT_MS
  );

  it(
    "leaves the settle-detection session read unfiltered",
    async () => {
      await renderAtMonth();

      fireEvent.click(screen.getByLabelText(RANGE_7D_LABEL));
      await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_7D_ME));

      for (const call of hooks.useAgentSessions.mock.calls.filter(
        ([query]) => (query as { countOnly?: boolean })?.countOnly !== true
      )) {
        expect(Object.keys(call[0] ?? {}).sort()).toEqual(["limit"]);
      }
      expect(hooks.useAgentSessions).toHaveBeenCalled();
      expect(sessionsValue()).not.toBe(String(UNFILTERED_LIST_TOTAL));
    },
    CASE_TIMEOUT_MS
  );
});

async function renderAtMonth(): Promise<void> {
  render(dashboard());
  fireEvent.click(await screen.findByLabelText(RANGE_30D_LABEL));
  await waitFor(() => expect(sessionsValue()).toBe(SESSIONS_30D_ME));
}

function sessionsValue(): string {
  return getMetricValueRow(SESSIONS_CARD_LABEL).textContent?.trim() ?? "";
}

function utilizationFor(period: InsightsPeriod, scope: InsightsScope) {
  const windowDays = WINDOW_DAYS[period];
  if (windowDays === undefined) {
    throw new Error(`No window seeded for period ${period}`);
  }
  const counted = SESSION_CORPUS.filter(
    (session) =>
      session.ageDays <= windowDays &&
      (scope === InsightsScope.Org || session.owner === OWNER)
  );
  const sessions: KpiStat = {
    key: InsightsKpiKey.Sessions,
    label: SESSIONS_CARD_LABEL,
    value: counted.length,
    format: KpiFormat.Number,
    sub: "agent sessions run",
    deltaPct: null,
  };
  return {
    isSuccess: true,
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    data: { kpis: [sessions], charts: { eventActivity: { points: [] } } },
  };
}

function settledSection(data: unknown) {
  return {
    isSuccess: true,
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    data,
  };
}

function stubSections() {
  hooks.useDeliveryInsights.mockReturnValue(
    settledSection({ kpis: [], charts: { prTrend: { points: [] } } })
  );
  hooks.useUtilizationInsights.mockImplementation(
    (period: InsightsPeriod, scope: InsightsScope) =>
      utilizationFor(period, scope)
  );
  hooks.useAgentsInsights.mockReturnValue(
    settledSection({ kpis: [], charts: { modelBreakdown: [] } })
  );
  hooks.useAgentSessions.mockReturnValue({
    data: { total: UNFILTERED_LIST_TOTAL, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    dataUpdatedAt: 1,
  });
}

function installDesktopApi() {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: {
        getInsights: vi.fn(async () => ({ charts: {}, kpis: [] })),
      },
      getGitHubIntegrationStatus: vi.fn(async () => ({ connected: true })),
      openGitHubConnect: vi.fn(async () => ({ ok: true })),
    },
  });
}

function orgScopeLabel(): string {
  const option = SCOPE_TOGGLE_OPTIONS.find(
    (candidate) => candidate.value === InsightsScope.Org
  );
  if (!option) {
    throw new Error("The scope toggle no longer offers an Organization option");
  }
  return option.label;
}

function dashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const memory = createMemoryNavigation({ initialPath: "/dashboard" });
  return (
    <QueryClientProvider client={queryClient}>
      <NavigationProvider adapter={memory.adapter}>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <DashboardPage />
        </FeatureFlagAdapterProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
}
