import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { AgentSessionListCapability } from "@repo/api/src/types/agent-session-list-contract";
import { ReadSource } from "@repo/api/src/types/read-source";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import {
  CLOUD_FRESH_SESSIONS_SOURCE_STATE,
  markDesktopSessionsListSourceState,
  toDesktopLocalFallbackList,
} from "../../../shared-agent-sessions/desktop-session-source-precedence";
import { SessionsView } from "../SessionsView";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  createCompositeSessionsViewTestDataSource,
  createLegacySessionsViewTestDataSource,
  keysetReadFromPageDataRead,
  SessionsViewTestProviders,
} from "./fixtures/sessions-view-render-fixture";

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

const captured = vi.hoisted(() => ({
  seams: null as Record<string, unknown> | null,
  surface: null as Record<string, unknown> | null,
}));

const coreMode = vi.hoisted(() => ({ current: "cloud" as "cloud" | "local" }));

const walkList = vi.hoisted(() => ({
  current: undefined as AgentSessionListResponse | undefined,
}));

let desktopApiDescriptor: PropertyDescriptor | undefined;

vi.mock(
  "@repo/app/agents/components/sessions/use-session-linked-entity-seams",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@repo/app/agents/components/sessions/use-session-linked-entity-seams")
      >();
    return {
      ...original,
      useSessionLinkedEntitySeams: (
        args: Parameters<typeof original.useSessionLinkedEntitySeams>[0]
      ) => {
        captured.seams = args as unknown as Record<string, unknown>;
        return original.useSessionLinkedEntitySeams(args);
      },
    };
  }
);

vi.mock(
  "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@repo/app/agents/components/sessions/sessions-list-surface-v2")
      >();
    return {
      ...original,
      SessionsListSurfaceV2: (props: Record<string, unknown>) => {
        captured.surface = props;
        return <div data-testid={original.SESSIONS_HISTORY_LIST_TEST_ID} />;
      },
    };
  }
);

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock(
  "@repo/app/agents/hooks/use-agent-sessions-keyset-groups",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useAgentSessionsKeysetRead: () =>
      keysetReadFromPageDataRead(
        walkList.current
          ? { data: { list: walkList.current } }
          : hooks.useAgentSessionsPageData.mock.results.at(-1)?.value
      ),
  })
);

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
  useNavigation: () => ({ replace: vi.fn() }),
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
  useDesktopAppCoreMode: () =>
    coreMode.current === "cloud"
      ? DesktopAppCoreMode.Cloud
      : DesktopAppCoreMode.Local,
  useDesktopLocalReadReason: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated, userId: "user-1" },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("../../../shared-agent-sessions/use-desktop-identity", () => ({
  useDesktopIdentity: () => ({
    identity: { organizationSlug: "acme" },
    isResolved: true,
  }),
}));

vi.mock("../../../shared-agent-sessions/use-web-app-origin", () => ({
  useWebAppOrigin: () => ({
    origin: "https://app.closedloop.ai",
    isResolved: true,
  }),
}));

describe("SessionsView — linked-entity column seams (FEA-4209 / FEA-4210)", () => {
  beforeEach(() => {
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
    vi.clearAllMocks();
    captured.seams = null;
    captured.surface = null;
    walkList.current = undefined;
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
      setSort: vi.fn(),
      toggleColumn: vi.fn(),
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [
            createAgentSessionListItemFixture({
              id: "session-1",
              linkedArtifacts: [],
              project: null,
            }),
          ],
          total: 1,
          readSource: ReadSource.Cloud,
        },
        usage: {
          totalSessions: 1,
          totalInputTokens: 10,
          totalOutputTokens: 5,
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
        totalSessions: 1,
        totalInputTokens: 10,
        totalOutputTokens: 5,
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
    hooks.useLocalAgentSessionUsage.mockReturnValue({
      data: {
        totalSessions: 1,
        totalInputTokens: 10,
        totalOutputTokens: 5,
        byRepository: [],
      },
      isError: false,
    });
    hooks.useIngestProgress.mockReturnValue(null);
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        getAgentMonitorUrl: vi.fn().mockResolvedValue("http://127.0.0.1:7777"),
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

  it("opts the CLOUD-mode list and View menu into the linked-entity columns", async () => {
    coreMode.current = "cloud";
    render(<SessionsView />, {
      wrapper: SessionsViewTestProviders,
    });

    await waitFor(() => expect(captured.seams).not.toBeNull());
    expect(captured.seams?.showLinkedEntityColumns).toBe(true);
    expect(typeof captured.seams?.getIssueHref).toBe("function");
    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(typeof captured.surface?.renderIssues).toBe("function");
    expect(typeof captured.surface?.renderProjects).toBe("function");
  });

  it("keeps source defaults on an empty fresh-composite cloud page", async () => {
    coreMode.current = "cloud";
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: { items: [], readSource: ReadSource.Cloud, total: 0 } },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    const dataSource = createCompositeSessionsViewTestDataSource();

    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders dataSource={dataSource}>
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.seams).toMatchObject({ showLinkedEntityColumns: true });
    expect(captured.surface?.renderIssues).toBeTypeOf("function");
    expect(captured.surface?.renderProjects).toBeTypeOf("function");
    expect(captured.surface?.renderPriority).toBeTypeOf("function");
  });

  it("keeps the legacy flag-off cloud seams enabled on an empty page", async () => {
    coreMode.current = "cloud";
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: { items: [], readSource: ReadSource.Cloud, total: 0 } },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });

    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders
          dataSource={createLegacySessionsViewTestDataSource()}
        >
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.seams).toMatchObject({ showLinkedEntityColumns: true });
    expect(captured.surface?.renderIssues).toBeTypeOf("function");
    expect(captured.surface?.renderProjects).toBeTypeOf("function");
    expect(captured.surface?.renderPriority).toBeTypeOf("function");
  });

  it("keeps the flag-off Local mode out of linked-entity columns", async () => {
    coreMode.current = "local";
    const localRow = createAgentSessionListItemFixture({
      id: "local-session",
      priority: null,
    });
    Reflect.deleteProperty(localRow, "linkedArtifacts");
    Reflect.deleteProperty(localRow, "project");
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: {
          items: [localRow],
          total: 1,
          readSource: ReadSource.Local,
        },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    const dataSource = createLegacySessionsViewTestDataSource();
    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders dataSource={dataSource}>
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.seams).not.toBeNull());
    expect(captured.seams?.showLinkedEntityColumns).toBe(false);
    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.surface?.renderIssues).toBeUndefined();
    expect(captured.surface?.renderProjects).toBeUndefined();
  });

  it("withholds flag-off Priority when a version-skew source has no writer", async () => {
    coreMode.current = "cloud";
    const localRow = createAgentSessionListItemFixture({
      id: "local-session",
      priority: null,
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: { items: [localRow], total: 1, readSource: ReadSource.Local },
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    const dataSource = createLegacySessionsViewTestDataSource();
    Reflect.deleteProperty(dataSource, "updatePriority");

    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders dataSource={dataSource}>
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.surface?.renderPriority).toBeUndefined();
  });

  it("keeps enabled fallback Priority visible when the row has a read-only operand", async () => {
    coreMode.current = "cloud";
    const fallbackList = toDesktopLocalFallbackList({
      items: [
        createAgentSessionListItemFixture({
          externalSessionId: "external-local-fallback",
          id: "local-fallback",
          priority: null,
        }),
      ],
      total: 1,
      viewerScope: AgentSessionViewerScope.Organization,
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: fallbackList },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    const dataSource = createCompositeSessionsViewTestDataSource();
    Reflect.deleteProperty(dataSource, "updatePriority");

    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders dataSource={dataSource}>
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.surface?.renderPriority).toBeTypeOf("function");
  });

  it("ISS-13034 presents the walk's rows by the walk's source, not the combined read's", async () => {
    coreMode.current = "cloud";
    const row = createAgentSessionListItemFixture({
      externalSessionId: "external-local-fallback",
      id: "local-fallback",
    });
    Reflect.deleteProperty(row, "linkedArtifacts");
    Reflect.deleteProperty(row, "project");
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: {
        list: markDesktopSessionsListSourceState(
          {
            items: [row],
            total: 1,
            viewerScope: AgentSessionViewerScope.Organization,
          },
          CLOUD_FRESH_SESSIONS_SOURCE_STATE
        ),
      },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });
    walkList.current = toDesktopLocalFallbackList({
      items: [row],
      total: 1,
      viewerScope: AgentSessionViewerScope.Organization,
    });

    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders
          dataSource={createCompositeSessionsViewTestDataSource()}
        >
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.seams).toMatchObject({ showLinkedEntityColumns: false });
  });

  it("AC-008 DT-SP-11 keeps shipped cloud-mode capabilities available for fallback rows", async () => {
    coreMode.current = "cloud";
    const fallbackList = toDesktopLocalFallbackList({
      items: [
        createAgentSessionListItemFixture({
          externalSessionId: "external-local-fallback",
          id: "local-fallback",
          linkedArtifacts: [],
          name: "Local fallback",
          priority: null,
          tagPermissions: { canApply: true, canRemove: true },
          tags: [],
        }),
      ],
      pageInfo: {
        capability: AgentSessionListCapability.ServerPaginationV1,
        limit: 25,
        offset: 0,
      },
      total: 14,
      viewerScope: AgentSessionViewerScope.Organization,
    });
    hooks.useAgentSessionsPageData.mockReturnValue({
      data: { list: fallbackList },
      isFetching: false,
      isPlaceholderData: false,
      isLoading: false,
      isError: false,
    });

    const dataSource = createCompositeSessionsViewTestDataSource();
    render(<SessionsView />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SessionsViewTestProviders dataSource={dataSource}>
          {children}
        </SessionsViewTestProviders>
      ),
    });

    await waitFor(() => expect(captured.surface).not.toBeNull());
    expect(captured.seams).toMatchObject({ showLinkedEntityColumns: true });
    expect(captured.seams?.getIssueHref).toBeTypeOf("function");
    expect(captured.surface?.renderIssues).toBeTypeOf("function");
    expect(captured.surface?.renderProjects).toBeTypeOf("function");
    expect(captured.surface?.renderPriority).toBeTypeOf("function");
    expect(captured.surface?.renderTags).toBeTypeOf("function");
    expect(captured.surface?.exportItem).toBeDefined();
    expect(captured.surface?.rows).toEqual([
      expect.objectContaining({ id: "local-fallback" }),
    ]);
    const getSessionHref = captured.surface?.getSessionHref;
    if (typeof getSessionHref !== "function") {
      throw new Error("Sessions surface did not expose its detail href seam.");
    }
    expect(getSessionHref({ id: "local-fallback" })).toBe(
      "/sessions/local-fallback"
    );
  });
});
