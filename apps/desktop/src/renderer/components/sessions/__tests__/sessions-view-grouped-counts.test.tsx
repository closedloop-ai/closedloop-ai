import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import {
  LIST_PAGE_CAPABILITY,
  type ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import type { AgentSessionsKeysetRequest } from "@repo/app/agents/data-source/agent-sessions-keyset";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SessionSortDir } from "@repo/app/agents/lib/session-sort-group";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { createDesktopCloudPrimaryAgentSessionsDataSource } from "../../../shared-agent-sessions/desktop-agent-sessions-data-source";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { createLocalAgentSessionsDataSource } from "../../../shared-agent-sessions/local-agent-sessions-data-source";
import { SessionsView } from "../SessionsView";
import { sessionsRememberedStore } from "./fixtures/sessions-remembered-store";

const appMode = vi.hoisted(() => ({ current: "cloud" as string }));

const hooks = vi.hoisted(() => ({
  useAgentSessionAnalytics: vi.fn(),
  useAgentSessionsPageData: vi.fn(),
  useAgentSessionUsage: vi.fn(),
  useLocalAgentSessionUsage: vi.fn(),
  useSessionsViewState: vi.fn(),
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
  useIngestProgress: () => null,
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
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: () => ({ dateRange: "7d", setDateRange: vi.fn() }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ replace: vi.fn() }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/sessions",
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: () => null,
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: () => appMode.current,
  useDesktopLocalReadReason: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated },
    beginSignIn: vi.fn(),
    cancelSignIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

const ADA = "user-ada";
const ADA_NAME = "Ada Lovelace";
const BEA = "user-bea";
const ADA_COUNT = 30;
const BEA_COUNT = 4;
const NEXT_CURSOR = "ada-cursor-2";
const DIGITS = /\d/;

const HEADERS: ListPageGroups = {
  groups: [
    { key: ADA, count: ADA_COUNT },
    { key: BEA, count: BEA_COUNT },
  ],
  total: ADA_COUNT + BEA_COUNT,
  pageInfo: {
    capability: LIST_PAGE_CAPABILITY,
    limit: DEFAULT_TABLE_PAGE_SIZE,
    now: "2026-11-11T00:00:00.000Z",
  },
};

const SourceKind = {
  Http: "http",
  CloudPrimary: "cloud-primary",
  Local: "local",
} as const;
type SourceKind = (typeof SourceKind)[keyof typeof SourceKind];

let desktopApiDescriptor: PropertyDescriptor | undefined;

const GROUPED_BY_OWNER_STORE = sessionsRememberedStore({
  groupBy: SessionGroupBy.Owner,
});

beforeEach(() => {
  vi.clearAllMocks();
  appMode.current = DesktopAppCoreMode.Cloud;
  hooks.useSessionsViewState.mockReturnValue({
    rememberedStore: GROUPED_BY_OWNER_STORE,
    columnOrder: undefined,
    hiddenSummaryCards: new Set<string>(),
    isViewReady: true,
    resetView: vi.fn(),
    secondarySorts: [],
    setColumnOrder: vi.fn(),
    setGroupBy: vi.fn(),
    setSecondarySorts: vi.fn(),
    setSort: vi.fn(),
    sortDir: SessionSortDir.Desc,
    sortKey: null,
    toggleColumn: vi.fn(),
    toggleSummaryCard: vi.fn(),
    visibleColumns: new Set<string>(["name", "owner"]),
  });
  hooks.useAgentSessionsPageData.mockReturnValue({
    data: undefined,
    isError: false,
    isFetching: false,
    isLoading: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  });
  hooks.useAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
  });
  hooks.useAgentSessionAnalytics.mockReturnValue({ data: undefined });
  hooks.useLocalAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
  });
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getAgentMonitorUrl: vi.fn().mockRejectedValue(new Error("no monitor")),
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

describe("Desktop Sessions grouped header counts (ISS-13908, ISS-14253)", () => {
  it.each([SourceKind.Http, SourceKind.CloudPrimary, SourceKind.Local])(
    "states each Owner group's server count, not its loaded rows (%s source)",
    async (kind) => {
      const listGroups = vi.fn().mockResolvedValue(HEADERS);
      const listPage = vi.fn(groupPage);
      renderSessionsView(dataSource(kind, listGroups, listPage));

      await screen.findAllByText("Ada session 0");
      const headers = groupHeaders();
      const ada = headers.filter((header) =>
        header.textContent?.includes(ADA_NAME)
      );
      const bea = headers.filter(
        (header) => !header.textContent?.includes(ADA_NAME)
      );
      expect(ada.length).toBeGreaterThan(0);
      expect(bea).toHaveLength(ada.length);
      for (const header of ada) {
        expect(countOccurrences(header.textContent, `${ADA_COUNT}`)).toBe(1);
        expect(header.textContent).not.toContain(`${DEFAULT_TABLE_PAGE_SIZE}`);
      }
      for (const header of bea) {
        expect(countOccurrences(header.textContent, `${BEA_COUNT}`)).toBe(1);
      }
    }
  );

  it("loads no page-local rows to count while the header read is pending", async () => {
    const listGroups = vi.fn(
      () => new Promise<ListPageGroups>(() => undefined)
    );
    const listPage = vi.fn(groupPage);
    renderSessionsView(dataSource(SourceKind.Http, listGroups, listPage));

    await waitFor(() => expect(listGroups).toHaveBeenCalled());
    expect(listPage).not.toHaveBeenCalled();
    for (const header of groupHeaders()) {
      expect(header.textContent ?? "").not.toMatch(DIGITS);
    }
  });
});

function renderSessionsView(source: AgentSessionsDataSource): void {
  render(<SessionsView />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Providers source={source}>{children}</Providers>
    ),
  });
}

function Providers({
  children,
  source,
}: {
  children: ReactNode;
  source: AgentSessionsDataSource;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <AppCoreStoryProviders>
      <SurfaceAnalyticsProvider
        capture={() => undefined}
        surface={Surface.Desktop}
      >
        <AgentSessionsDataSourceProvider dataSource={source}>
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </AgentSessionsDataSourceProvider>
      </SurfaceAnalyticsProvider>
    </AppCoreStoryProviders>
  );
}

function dataSource(
  kind: SourceKind,
  listGroups: AgentSessionsDataSource["listGroups"],
  listPage: AgentSessionsDataSource["listPage"]
): AgentSessionsDataSource {
  if (kind === SourceKind.Local) {
    return localDataSource(listGroups, listPage);
  }
  const cloud: AgentSessionsDataSource = {
    ...unusedReads(kind),
    listGroups,
    listPage,
  };
  if (kind === SourceKind.Http) {
    return cloud;
  }
  return createDesktopCloudPrimaryAgentSessionsDataSource({
    cloudSource: cloud,
    identity: { organizationId: "org-1", userId: ADA },
    localSource: unusedReads("local"),
  });
}

function localDataSource(
  listGroups: AgentSessionsDataSource["listGroups"],
  listPage: AgentSessionsDataSource["listPage"]
): AgentSessionsDataSource {
  appMode.current = DesktopAppCoreMode.Local;
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getAgentMonitorUrl: vi.fn().mockResolvedValue({
        localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
      }),
      onDbChanged: vi.fn(() => undefined),
    },
  });
  const unused = () => Promise.reject(new Error("local-ipc read unused"));
  return createLocalAgentSessionsDataSource({
    agentSessionsApi: {
      list: unused,
      detail: () => Promise.resolve(null),
      usage: unused,
      analytics: unused,
      pageData: unused,
      listGroups: async (request) => ({
        groups: await listGroups({
          filters: {},
          limit: request.limit ?? DEFAULT_TABLE_PAGE_SIZE,
          groupBy: request.groupBy,
        }),
      }),
      listPage: async (request) => ({
        page: await listPage({
          filters: {},
          limit: request.limit ?? DEFAULT_TABLE_PAGE_SIZE,
          ...(request.group === undefined ? {} : { group: request.group }),
          ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
        }),
      }),
    },
  });
}

function unusedReads(scope: string): AgentSessionsDataSource {
  return {
    scope,
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn().mockRejectedValue(new Error(`${scope} list unused`)),
    detail: vi.fn().mockRejectedValue(new Error(`${scope} detail unused`)),
    usage: vi.fn().mockRejectedValue(new Error(`${scope} usage unused`)),
    analytics: vi
      .fn()
      .mockRejectedValue(new Error(`${scope} analytics unused`)),
    pageData: vi.fn().mockRejectedValue(new Error(`${scope} pageData unused`)),
  };
}

function groupPage(
  request: AgentSessionsKeysetRequest
): Promise<AgentSessionKeysetListPage> {
  const groupKey = request.group?.groupKey ?? ADA;
  if (groupKey !== ADA || request.cursor !== undefined) {
    return new Promise(() => undefined);
  }
  return Promise.resolve({
    items: Array.from({ length: DEFAULT_TABLE_PAGE_SIZE }, (_, index) => ({
      ...createAgentSessionListItemFixture({
        externalSessionId: `ada-external-${index}`,
        id: `ada-${index}`,
        name: `Ada session ${index}`,
        user: {
          avatarUrl: null,
          email: "ada@example.com",
          firstName: "Ada",
          id: ADA,
          lastName: "Lovelace",
        },
      }),
      status: SESSION_STATUS.INACTIVE,
    })),
    hasMore: true,
    nextCursor: NEXT_CURSOR,
    pageInfo: HEADERS.pageInfo,
  });
}

function groupHeaders(): HTMLElement[] {
  return screen
    .queryAllByRole("button", { expanded: true })
    .filter((button) => button.hasAttribute("data-grid-group-toggle"));
}

function countOccurrences(
  text: string | null | undefined,
  needle: string
): number {
  return (text ?? "").split(needle).length - 1;
}
