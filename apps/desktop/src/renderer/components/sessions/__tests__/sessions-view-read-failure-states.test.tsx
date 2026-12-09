import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { ReadSource } from "@repo/api/src/types/read-source";
import {
  createAgentSessionAnalyticsFixture,
  createAgentSessionUsageSummaryFixture,
} from "@repo/app/agents/components/sessions/session-list-fixtures";
import {
  SESSIONS_FILTERED_EMPTY_TITLE,
  SessionsEmptyState,
} from "@repo/app/agents/components/sessions/sessions-empty-state";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { agentSessionKeys } from "@repo/app/agents/hooks/agent-session-keys";
import { useAgentSessionsPageData } from "@repo/app/agents/hooks/use-agent-sessions";
import { SESSIONS_SEARCH_PARAM } from "@repo/app/agents/lib/session-url-scope-params";
import {
  MAX_TRANSIENT_QUERY_RETRIES,
  makeQueryClient,
} from "@repo/app/shared/query/query-client";
import {
  defaultScheduler,
  notifyManager,
  type QueryClient,
  QueryClientProvider,
  type UseQueryResult,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE } from "../../../../shared/shared-agent-sessions-contract";
import { TransientSourceError } from "../../../shared/transient-source-error";
import { createDesktopCloudPrimaryAgentSessionsDataSource } from "../../../shared-agent-sessions/desktop-agent-sessions-data-source";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { toDesktopLocalFallbackList } from "../../../shared-agent-sessions/desktop-session-source-precedence";
import { SessionsView } from "../SessionsView";
import { deriveSessionsAvailability } from "../sessions-summary-cards-state";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";

const OUTAGE_TITLE = "Couldn't load sessions";
const ONBOARDING_TITLE = "No sessions synced yet";
const SYNCING_TITLE = "Getting your sessions ready";
const NEUTRAL_EMPTY_TITLE = "No sessions yet";
const RECOVERY_ACTION_NAME = "Clear filters and reload";

const hooks = vi.hoisted(() => ({
  useLocalAgentSessionUsage: vi.fn(),
  useIngestProgress: vi.fn(),
  useSessionsViewState: vi.fn(),
  useSharedDateRange: vi.fn(),
  useSearchParamsValue: vi.fn(),
}));

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));

const capturedSummary: {
  props: { isError: boolean; isLoading: boolean } | null;
} = { props: null };

const appCoreMode = vi.hoisted(() => ({
  value: "" as (typeof DesktopAppCoreMode)[keyof typeof DesktopAppCoreMode],
}));

let desktopApiDescriptor: PropertyDescriptor | undefined;

vi.mock("@repo/app/agents/components/sessions/sessions-summary-cards", () => ({
  SessionsSummaryCards: (props: { isError: boolean; isLoading: boolean }) => {
    capturedSummary.props = {
      isError: props.isError,
      isLoading: props.isLoading,
    };
    return <div data-testid="sessions-summary-cards" />;
  },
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
  useHasConnectedAgent: () => ({ data: false }),
}));

vi.mock("@repo/app/agents/hooks/use-sessions-view-state", () => ({
  useSessionsViewState: hooks.useSessionsViewState,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: vi.fn().mockResolvedValue([]),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }),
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

vi.mock("@repo/navigation/link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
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
  useDesktopAppCoreMode: () => appCoreMode.value,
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

const EMPTY_USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  { totalSessions: 0 }
);

const EMPTY_ANALYTICS = createAgentSessionAnalyticsFixture(
  AgentSessionViewerScope.Organization,
  { byRepository: [] }
);

const EMPTY_PAGE_DATA: AgentSessionsPageData = {
  list: {
    items: [],
    readSource: ReadSource.Cloud,
    total: 0,
    viewerScope: AgentSessionViewerScope.Organization,
  },
  usage: EMPTY_USAGE,
};

const EMPTY_KEYSET_PAGE: AgentSessionKeysetListPage = {
  items: [],
  total: 0,
  hasMore: false,
  pageInfo: {
    capability: LIST_PAGE_CAPABILITY,
    limit: DEFAULT_TABLE_PAGE_SIZE,
    now: "2026-11-05T00:00:00.000Z",
  },
};

const PARTIAL_EMPTY_PAGE_DATA: AgentSessionsPageData = {
  list: toDesktopLocalFallbackList(EMPTY_PAGE_DATA.list),
  usage: EMPTY_USAGE,
};

type ReadBehavior = "succeed" | "fail" | "failTransiently" | "hold" | "partial";

let readBehavior: ReadBehavior;
let pageDataCallCount: number;
let queryClient: QueryClient;
let releaseHeldRead: (() => void) | null;

function createControllableDataSource(): AgentSessionsDataSource {
  const source: AgentSessionsDataSource = {
    scope: "iss-7528-test",
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    pageData: () => {
      pageDataCallCount += 1;
      if (readBehavior === "hold") {
        return new Promise<AgentSessionsPageData>((resolve) => {
          releaseHeldRead = () => resolve(EMPTY_PAGE_DATA);
        });
      }
      if (readBehavior === "failTransiently") {
        return Promise.reject(dbHostExited());
      }
      if (readBehavior === "fail") {
        return Promise.reject(new Error("sessions page read failed"));
      }
      if (readBehavior === "partial") {
        return Promise.resolve(PARTIAL_EMPTY_PAGE_DATA);
      }
      return Promise.resolve(EMPTY_PAGE_DATA);
    },
    listPage: () => {
      if (readBehavior === "failTransiently") {
        return Promise.reject(dbHostExited());
      }
      if (readBehavior === "fail") {
        return Promise.reject(new Error("sessions keyset read failed"));
      }
      return Promise.resolve(EMPTY_KEYSET_PAGE);
    },
    usage: () => Promise.resolve(EMPTY_USAGE),
    list: () => Promise.reject(new Error("list is not read by this view")),
    detail: () => Promise.reject(new Error("detail is not read by this view")),
    analytics: () => Promise.resolve(EMPTY_ANALYTICS),
  };
  if (readBehavior !== "partial") {
    return source;
  }
  return createDesktopCloudPrimaryAgentSessionsDataSource({
    cloudSource: {
      ...source,
      pageData: () => {
        pageDataCallCount += 1;
        return Promise.reject(new Error("cloud unavailable"));
      },
      listPage: () => Promise.reject(new Error("cloud unavailable")),
    },
    identity: { organizationId: "org-1", userId: "user-1" },
    localSource: {
      ...source,
      list: () => Promise.resolve(EMPTY_PAGE_DATA.list),
    },
  });
}

function createDesktopSessionsQueryClient(): QueryClient {
  const client = makeQueryClient({
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, retryDelay: 0 },
  });
  return client;
}

function renderSessionsView() {
  return render(
    <QueryClientProvider client={queryClient}>
      <AgentSessionsDataSourceProvider
        dataSource={createControllableDataSource()}
      >
        <SessionsView />
      </AgentSessionsDataSourceProvider>
    </QueryClientProvider>
  );
}

function settledErroredPageRead() {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: agentSessionKeys.pageDataRoot() })
    .find((query) => query.state.status === "error");
}

async function refetchPageData() {
  await act(async () => {
    await Promise.all([
      queryClient.refetchQueries({
        queryKey: agentSessionKeys.pageDataRoot(),
      }),
      queryClient.refetchQueries({ queryKey: agentSessionKeys.lists() }),
    ]);
  });
}

function installDesktopApi() {
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getAgentMonitorUrl: vi.fn().mockResolvedValue({
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
      }),
      onDbChanged: vi.fn(() => undefined),
      recordDeadEndTelemetry: vi.fn().mockResolvedValue({ ok: true }),
    },
  });
}

function restoreDesktopApi() {
  if (desktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  desktopApiDescriptor = undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  readBehavior = "succeed";
  pageDataCallCount = 0;
  releaseHeldRead = null;
  installDesktopApi();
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
    columnOrder: undefined,
    setColumnOrder: vi.fn(),
    setSort: vi.fn(),
    toggleColumn: vi.fn(),
    resetView: vi.fn(),
  });
  hooks.useLocalAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
  });
  hooks.useIngestProgress.mockReturnValue(null);
  capturedSummary.props = null;
  appCoreMode.value = DesktopAppCoreMode.Cloud;
  queryClient = createDesktopSessionsQueryClient();
  notifyManager.setScheduler((callback) => callback());
});

afterEach(() => {
  cleanup();
  notifyManager.setScheduler(defaultScheduler);
  releaseHeldRead?.();
  releaseHeldRead = null;
  queryClient.clear();
  restoreDesktopApi();
});

describe("desktop Sessions list read-failure states (ISS-7528)", () => {
  it("mounts no source badge for the legacy Sessions list", async () => {
    renderSessionsView();

    expect(await screen.findByText(ONBOARDING_TITLE)).not.toBeNull();
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  it("renders the unavailable treatment for an unfiltered zero-row partial read", async () => {
    readBehavior = "partial";

    renderSessionsView();

    expect(await screen.findByText(OUTAGE_TITLE)).not.toBeNull();
    expect(screen.queryByText(ONBOARDING_TITLE)).toBeNull();
    expect(screen.queryByText(NEUTRAL_EMPTY_TITLE)).toBeNull();
    expect(screen.queryByText(SESSIONS_FILTERED_EMPTY_TITLE)).toBeNull();
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  it("renders the unavailable treatment for a filtered zero-row partial read", async () => {
    readBehavior = "partial";
    hooks.useSearchParamsValue.mockReturnValue(
      new URLSearchParams([[SESSIONS_SEARCH_PARAM, "no-match"]])
    );

    renderSessionsView();

    expect(await screen.findByText(OUTAGE_TITLE)).not.toBeNull();
    expect(screen.queryByText(ONBOARDING_TITLE)).toBeNull();
    expect(screen.queryByText(NEUTRAL_EMPTY_TITLE)).toBeNull();
    expect(screen.queryByText(SESSIONS_FILTERED_EMPTY_TITLE)).toBeNull();
  });

  it("keeps the onboarding empty when a refetch fails over a read that already succeeded", async () => {
    renderSessionsView();

    expect(await screen.findByText(ONBOARDING_TITLE)).not.toBeNull();

    readBehavior = "fail";
    const callsBeforeRefetch = pageDataCallCount;
    await refetchPageData();

    expect(pageDataCallCount).toBeGreaterThan(callsBeforeRefetch);
    const settled = settledErroredPageRead();
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();

    expect(screen.getByText(ONBOARDING_TITLE)).not.toBeNull();
    expect(screen.queryByText(OUTAGE_TITLE)).toBeNull();
    expect(screen.queryByText(SYNCING_TITLE)).toBeNull();
  });

  it("claims the outage when the very first read fails and no data was ever held", async () => {
    readBehavior = "fail";

    renderSessionsView();

    expect(await screen.findByText(OUTAGE_TITLE)).not.toBeNull();
    const errored = settledErroredPageRead();
    expect(errored).toBeDefined();
    expect(errored?.state.data).toBeUndefined();
    expect(screen.queryByText(ONBOARDING_TITLE)).toBeNull();
  });

  it("holds the quiet reconnecting empty while a settled TRANSIENT failure is being re-read", async () => {
    appCoreMode.value = DesktopAppCoreMode.Local;
    renderSessionsView();

    expect(await screen.findByText(NEUTRAL_EMPTY_TITLE)).not.toBeNull();

    readBehavior = "failTransiently";
    await refetchPageData();

    const settled = settledErroredPageRead();
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();
    expect(settled?.state.fetchStatus).toBe("idle");
    expect(settled?.state.fetchFailureCount).toBeGreaterThanOrEqual(
      MAX_TRANSIENT_QUERY_RETRIES
    );
    expect(screen.getByText(OUTAGE_TITLE)).not.toBeNull();

    readBehavior = "hold";
    const reRead = queryClient.refetchQueries({
      queryKey: agentSessionKeys.pageDataRoot(),
    });
    await act(async () => {
      await Promise.resolve();
    });

    const reReading = queryClient
      .getQueryCache()
      .findAll({ queryKey: agentSessionKeys.pageDataRoot() })
      .at(0);
    expect(reReading?.state.fetchStatus).toBe("fetching");
    expect(reReading?.state.status).toBe("error");

    await waitFor(() => expect(screen.getByText(SYNCING_TITLE)).not.toBeNull());
    expect(screen.queryByText(OUTAGE_TITLE)).toBeNull();
    expect(screen.queryByText(NEUTRAL_EMPTY_TITLE)).toBeNull();

    await act(async () => {
      releaseHeldRead?.();
      await reRead;
    });
    await waitFor(() =>
      expect(screen.getByText(NEUTRAL_EMPTY_TITLE)).not.toBeNull()
    );
  });

  it("falls through to the error card WITH a recovery action once a TRANSIENT refetch exhausts its retries", async () => {
    appCoreMode.value = DesktopAppCoreMode.Local;
    renderSessionsView();

    expect(await screen.findByText(NEUTRAL_EMPTY_TITLE)).not.toBeNull();

    readBehavior = "failTransiently";
    await refetchPageData();

    const settled = settledErroredPageRead();
    expect(settled).toBeDefined();
    expect(settled?.state.fetchStatus).toBe("idle");
    expect(settled?.state.fetchFailureCount).toBeGreaterThanOrEqual(
      MAX_TRANSIENT_QUERY_RETRIES
    );

    expect(screen.queryByText(SYNCING_TITLE)).toBeNull();
    expect(screen.getByText(OUTAGE_TITLE)).not.toBeNull();
    expect(screen.queryByText(NEUTRAL_EMPTY_TITLE)).toBeNull();
    expect(
      screen.getByRole("link", { name: RECOVERY_ACTION_NAME })
    ).not.toBeNull();
  });

  it("keeps the neutral empty in LOCAL mode when a refetch fails over a succeeded read", async () => {
    appCoreMode.value = DesktopAppCoreMode.Local;
    renderSessionsView();

    expect(await screen.findByText(NEUTRAL_EMPTY_TITLE)).not.toBeNull();

    readBehavior = "fail";
    await refetchPageData();

    const settled = settledErroredPageRead();
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();

    expect(screen.getByText(NEUTRAL_EMPTY_TITLE)).not.toBeNull();
    expect(screen.queryByText(OUTAGE_TITLE)).toBeNull();
    expect(screen.queryByText(SYNCING_TITLE)).toBeNull();
  });

  it("keeps the summary cards out of their error state when a refetch fails over held usage", async () => {
    renderSessionsView();

    expect(await screen.findByText(ONBOARDING_TITLE)).not.toBeNull();
    expect(capturedSummary.props?.isError).toBe(false);

    readBehavior = "fail";
    await refetchPageData();

    const settled = settledErroredPageRead();
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();

    expect(capturedSummary.props?.isError).toBe(false);
    expect(capturedSummary.props?.isLoading).toBe(false);
  });
});

describe("web/desktop parity for a refetch failure over held data (ISS-7528)", () => {
  it("renders the SAME empty state on both surfaces for one settled observer", async () => {
    const observed: { result: UseQueryResult<AgentSessionsPageData> | null } = {
      result: null,
    };

    function PageDataProbe() {
      observed.result = useAgentSessionsPageData({});
      return null;
    }

    render(
      <QueryClientProvider client={queryClient}>
        <AgentSessionsDataSourceProvider
          dataSource={createControllableDataSource()}
        >
          <PageDataProbe />
        </AgentSessionsDataSourceProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(observed.result?.isSuccess).toBe(true));

    readBehavior = "fail";
    await refetchPageData();

    const read = observed.result;
    expect(read?.isError).toBe(true);
    expect(read?.data).toBeDefined();

    const webIsUnavailable = read?.isLoadingError ?? false;
    const desktopIsUnavailable = deriveSessionsAvailability({
      displayState: "ready",
      isListError: read?.isError ?? false,
      isListLoadingError: read?.isLoadingError ?? false,
      isListErrorTransient: false,
      isListLoading: read?.isLoading ?? false,
    }).isUnavailable;

    const web = render(
      <SessionsEmptyState
        hasConnectedAgent={false}
        signals={{ hasActiveFilters: false, isUnavailable: webIsUnavailable }}
      />
    );
    const webTitle = web.container.textContent;
    web.unmount();

    const desktop = render(
      <SessionsEmptyState
        hasConnectedAgent={false}
        signals={{
          hasActiveFilters: false,
          isUnavailable: desktopIsUnavailable,
        }}
      />
    );
    const desktopTitle = desktop.container.textContent;

    expect(desktopTitle).toBe(webTitle);
    expect(desktopTitle).toContain(ONBOARDING_TITLE);
  });
});

function dbHostExited(): TransientSourceError {
  return new TransientSourceError(
    "db-host exited (code: 1)",
    SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE
  );
}
