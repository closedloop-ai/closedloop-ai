import type { AgentSessionListResponse } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { createAgentSessionUsageSummaryFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { agentSessionKeys } from "@repo/app/agents/hooks/agent-session-keys";
import {
  defaultScheduler,
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionsPage from "../page";

const OUTAGE_TITLE = "Couldn't load sessions";
const ONBOARDING_TITLE = "No sessions synced yet";
const ONBOARDING_ACTION_NAME = "Connect a compute target";
const NEUTRAL_EMPTY_TITLE = "No sessions yet";

const { hasConnectedAgentMock } = vi.hoisted(() => ({
  hasConnectedAgentMock: { value: false as boolean | undefined },
}));

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: hasConnectedAgentMock.value }),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/acme/sessions",
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({ children }: { children?: ReactNode }) => (
    <div data-testid="header">{children}</div>
  ),
}));

const EMPTY_USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  { totalSessions: 0 }
);

const EMPTY_LIST: AgentSessionListResponse = {
  items: [],
  total: 0,
  viewerScope: AgentSessionViewerScope.Organization,
};

type ListBehavior = "succeed" | "fail";

let listBehavior: ListBehavior;
let listCallCount: number;
let queryClient: QueryClient;

function createControllableDataSource(): AgentSessionsDataSource {
  return {
    scope: "iss-7519-test",
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => {
      listCallCount += 1;
      if (listBehavior === "fail") {
        return Promise.reject(new Error("sessions list read failed"));
      }
      return Promise.resolve(EMPTY_LIST);
    },
    listPage: (request) => {
      listCallCount += 1;
      if (listBehavior === "fail") {
        return Promise.reject(new Error("sessions list read failed"));
      }
      return Promise.resolve({
        items: [],
        total: 0,
        hasMore: false,
        pageInfo: {
          capability: LIST_PAGE_CAPABILITY,
          limit: request.limit,
          now: new Date().toISOString(),
        },
      });
    },
    usage: () => Promise.resolve(EMPTY_USAGE),
    detail: () => Promise.reject(new Error("detail is not read by this page")),
    analytics: () =>
      Promise.reject(new Error("analytics is not read by this page")),
    pageData: () =>
      Promise.reject(new Error("pageData is not read by this page")),
  };
}

function renderSessionsPage() {
  return render(
    <QueryClientProvider client={queryClient}>
      <AgentSessionsDataSourceProvider
        dataSource={createControllableDataSource()}
      >
        <SessionsPage />
      </AgentSessionsDataSourceProvider>
    </QueryClientProvider>
  );
}

describe("sessions list read-failure states (ISS-7519)", () => {
  beforeEach(() => {
    listBehavior = "succeed";
    listCallCount = 0;
    hasConnectedAgentMock.value = false;
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    notifyManager.setScheduler((callback) => callback());
  });

  afterEach(() => {
    notifyManager.setScheduler(defaultScheduler);
    queryClient.clear();
  });

  it("keeps the onboarding state when a refetch fails over a read that already succeeded", async () => {
    renderSessionsPage();

    expect(await screen.findByText(ONBOARDING_TITLE)).toBeInTheDocument();

    listBehavior = "fail";
    const callsBeforeRefetch = listCallCount;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: agentSessionKeys.lists() });
    });

    expect(listCallCount).toBeGreaterThan(callsBeforeRefetch);
    const settled = queryClient
      .getQueryCache()
      .findAll({ queryKey: agentSessionKeys.lists() })
      .find((query) => query.state.status === "error");
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();

    expect(screen.getByText(ONBOARDING_TITLE)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: ONBOARDING_ACTION_NAME })
    ).toBeInTheDocument();
    expect(screen.queryByText(OUTAGE_TITLE)).not.toBeInTheDocument();
  });

  it("claims the outage when the very first read fails and no data was ever held", async () => {
    listBehavior = "fail";

    renderSessionsPage();

    expect(await screen.findByText(OUTAGE_TITLE)).toBeInTheDocument();
    const erroredQuery = queryClient
      .getQueryCache()
      .findAll({ queryKey: agentSessionKeys.lists() })
      .find((query) => query.state.status === "error");
    expect(erroredQuery).toBeDefined();
    expect(erroredQuery?.state.data).toBeUndefined();
    expect(screen.queryByText(ONBOARDING_TITLE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: ONBOARDING_ACTION_NAME })
    ).not.toBeInTheDocument();
  });

  it("renders the neutral empty, not an outage, when a refetch fails and the connected-agent signal is unknown", async () => {
    hasConnectedAgentMock.value = undefined;
    renderSessionsPage();

    expect(await screen.findByText(NEUTRAL_EMPTY_TITLE)).toBeInTheDocument();

    listBehavior = "fail";
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: agentSessionKeys.lists() });
    });

    const settled = queryClient
      .getQueryCache()
      .findAll({ queryKey: agentSessionKeys.lists() })
      .find((query) => query.state.status === "error");
    expect(settled).toBeDefined();
    expect(settled?.state.data).toBeDefined();

    expect(screen.getByText(NEUTRAL_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(OUTAGE_TITLE)).not.toBeInTheDocument();
  });
});
