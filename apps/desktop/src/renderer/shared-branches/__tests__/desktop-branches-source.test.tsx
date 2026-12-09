import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import {
  type BranchListResponse,
  type BranchRow,
  BranchViewerScope,
  encodeBranchId,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE } from "@repo/api/src/types/branch-list-work-budget";
import { BranchTraceCompletenessState } from "@repo/api/src/types/branch-trace";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import {
  useBranchesDataSource,
  useBranchesQueryContext,
} from "@repo/app/branches/data-source/provider";
import { useBranchTracePages } from "@repo/app/branches/hooks/use-branch-trace-pages";
import { useBranchesPageData } from "@repo/app/branches/hooks/use-branches";
import { makeBranchServerPage } from "@repo/app/branches/test-fixtures/branch-server-page-fixture";
import { canonicalBranchListResponseFixture } from "@repo/app/branches/test-fixtures/canonical-branch-projection";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  keepPreviousData,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DesktopAppCoreProvider } from "../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../types/desktop-api";
import { DesktopBranchesSource } from "../desktop-branches-source";

const LOCAL_SCOPE = "local";
const HTTP_SCOPE = "http";
const OVERRIDE_SCOPE = "override";

const SIGNED_OUT: DesktopAuthState = {
  status: DesktopAuthStatus.SignedOut,
  userId: null,
  organizationId: null,
};
const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};

const inertApiAdapter: ApiAdapter = {
  resolveApiOrigin: () => "http://test.local",
  fetch: () => Promise.reject(new Error("no remote REST API in tests")),
};

const overrideSource = {
  scope: OVERRIDE_SCOPE,
} as unknown as BranchesDataSource;

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function setupDesktopApi(
  initial: DesktopAuthState,
  stores: { localItems?: BranchRow[]; cloudList?: BranchListResponse } = {}
) {
  const listeners = new Set<(state: DesktopAuthState) => void>();
  const localItems = stores.localItems ?? [];
  const cloudList = stores.cloudList ?? canonicalBranchListResponseFixture;
  const localTrace = vi.fn(async () => ({
    items: [],
    sessions: [],
    qualifyingSessionCount: 0,
    completeness: { state: BranchTraceCompletenessState.Complete },
    aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
  }));
  const localList = vi.fn(async () =>
    makeBranchServerPage(localItems, BranchViewerScope.Self)
  );
  const cloudApiFetch = vi.fn(async (_request?: unknown) => ({
    kind: "response" as const,
    status: 200,
    statusText: "OK",
    headers: [["content-type", "application/json"]] as [string, string][],
    bodyText: JSON.stringify({
      success: true,
      data: cloudList,
    }),
  }));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(initial)),
      onDesktopAuthStateChanged: vi.fn(
        (listener: (state: DesktopAuthState) => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        }
      ),
      cloudApiFetch,
      agentSessionsApi: {
        analytics: vi.fn(async () => ({
          byAgentType: [],
          byProject: [],
          byRepository: [],
          byTool: [],
          viewerScope: AgentSessionViewerScope.Self,
        })),
        detail: vi.fn(async () => null),
        list: vi.fn(async () => ({
          items: [],
          total: 0,
          viewerScope: AgentSessionViewerScope.Self,
        })),
        usage: vi.fn(async () => null),
      },
      branchesApi: {
        trace: localTrace,
        list: localList,
        detail: vi.fn(async () => null),
        analytics: vi.fn(async () => ({})),
        usage: vi.fn(async () => ({})),
      },
      db: {
        listAgentComponents: vi.fn(async () => ({ items: [], total: 0 })),
        getAgentComponentDetail: vi.fn(async () => null),
      },
    },
  });
  return {
    cloudApiFetch,
    localList,
    localTrace,
    push(state: DesktopAuthState) {
      for (const listener of listeners) {
        listener(state);
      }
    },
  };
}

function forceOnline(value: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, "onLine");
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
  return () => {
    if (original) {
      Object.defineProperty(window.navigator, "onLine", original);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  };
}

let restoreOnline: (() => void) | null = null;

afterEach(() => {
  onlineManager.setOnline(true);
  restoreOnline?.();
  restoreOnline = null;
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

function appCoreWrapper(override?: BranchesDataSource) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DesktopAppCoreProvider>
        <DesktopBranchesSource override={override}>
          {children}
        </DesktopBranchesSource>
      </DesktopAppCoreProvider>
    );
  };
}

function StandaloneWrapper({ children }: { children: ReactNode }) {
  const queryClient = useMemo(() => new QueryClient(), []);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
        <ApiAdapterProvider adapter={inertApiAdapter}>
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter()}
          >
            <DesktopBranchesSource>{children}</DesktopBranchesSource>
          </FeatureFlagAdapterProvider>
        </ApiAdapterProvider>
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}

describe("DesktopBranchesSource", () => {
  it("loads cursor trace pages through the authenticated cloud adapter", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch, localTrace } = setupDesktopApi(AUTHENTICATED);
    cloudApiFetch.mockResolvedValue({
      kind: "response",
      status: 200,
      statusText: "OK",
      headers: [["content-type", "application/json"]],
      bodyText: JSON.stringify({
        success: true,
        data: {
          branchId: "branch-1",
          viewerScope: BranchViewerScope.Organization,
          items: [],
          overviewItems: [],
          hasMore: false,
          traceState: {
            sessions: [],
            qualifyingSessionCount: 0,
            completeness: { state: BranchTraceCompletenessState.Complete },
            aggregateCompleteness: {
              state: BranchTraceCompletenessState.Complete,
            },
          },
        },
      }),
    });
    const { result } = renderHook(
      () => {
        const source = useBranchesDataSource();
        return useBranchTracePages(
          source.scope === HTTP_SCOPE ? "branch-1" : ""
        );
      },
      { wrapper: appCoreWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(cloudApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/branches/branch-1/trace?pageMode=cursor&limit=100",
      })
    );
    expect(localTrace).not.toHaveBeenCalled();
    expect(result.current.hasNextPage).toBe(false);
  });

  it("keeps the local IPC trace available without a page capability", async () => {
    const { cloudApiFetch, localTrace } = setupDesktopApi(SIGNED_OUT);
    const { result } = renderHook(() => useBranchTracePages("branch-1"), {
      wrapper: StandaloneWrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(localTrace).toHaveBeenCalledWith("branch-1");
    expect(cloudApiFetch).not.toHaveBeenCalled();
    expect(result.current.hasNextPage).toBe(false);
  });

  it("selects the cloud HTTP source when authenticated + online", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);

    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(),
    });

    await waitFor(() => expect(result.current.scope).toBe(HTTP_SCOPE));
  });

  it("refetches cloud Branches reads on focus and reconnect as the cloud Sessions client does (ISS-10626)", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);

    const { result } = renderHook(
      () => ({
        branches: useBranchesQueryContext(),
        scope: useBranchesDataSource().scope,
        sessionsQueries: useQueryClient().getDefaultOptions().queries,
      }),
      { wrapper: appCoreWrapper() }
    );

    await waitFor(() => expect(result.current.scope).toBe(HTTP_SCOPE));
    const sessions = result.current.sessionsQueries;
    const branches = result.current.branches.queryPolicy;
    expect(sessions?.refetchOnWindowFocus).toBe(true);
    expect(branches?.refetchOnWindowFocus).toBe(true);
    expect(sessions?.refetchOnReconnect).toBe(false);
    expect(branches?.refetchOnReconnect).toBe(false);
  });

  it("routes Cloud Branch collaborator reads through the authenticated IPC transport", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch } = setupDesktopApi(AUTHENTICATED);
    const branchId = "55555555-5555-4555-8555-555555555551";
    cloudApiFetch.mockResolvedValue({
      kind: "response",
      status: 200,
      statusText: "OK",
      headers: [["content-type", "application/json"]],
      bodyText: JSON.stringify({
        success: true,
        data: unavailableArtifactCollaboratorBatchResponse(
          CollaboratorArtifactType.Branch,
          [branchId]
        ),
      }),
    });
    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(),
    });
    await waitFor(() => expect(result.current.scope).toBe(HTTP_SCOPE));

    const response = await result.current.collaborators?.([branchId]);

    expect(response?.results[0]?.artifactId).toBe(branchId);
    expect(cloudApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        path: expect.stringContaining("/artifacts/collaborators?"),
      })
    );
  });

  it("selects the local source when signed out", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(SIGNED_OUT);

    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(),
    });

    await waitFor(() => expect(result.current.scope).toBe(LOCAL_SCOPE));
    expect(result.current.scope).toBe(LOCAL_SCOPE);
  });

  it.each([
    { userId: "user-1", organizationId: null },
    { userId: undefined, organizationId: "org-1" },
    { userId: "user-1", organizationId: undefined },
  ])(
    "fails closed to local for incomplete identity $userId/$organizationId",
    async ({ userId, organizationId }) => {
      restoreOnline = forceOnline(true);
      setupDesktopApi({
        status: DesktopAuthStatus.Authenticated,
        userId,
        organizationId,
      } as DesktopAuthState);

      const { result } = renderHook(() => useBranchesDataSource(), {
        wrapper: appCoreWrapper(),
      });

      await waitFor(() => expect(result.current.scope).toBe(LOCAL_SCOPE));
    }
  );

  it("returns the connected canonical cloud projection unchanged", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);

    const { result } = renderHook(() => useBranchesPageData(), {
      wrapper: appCoreWrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(JSON.stringify(result.current.data?.list)).toBe(
      JSON.stringify(canonicalBranchListResponseFixture)
    );
    expect(
      JSON.stringify(result.current.data?.list.items[0]?.canonicalProjection)
    ).toBe(
      JSON.stringify(
        canonicalBranchListResponseFixture.items[0]?.canonicalProjection
      )
    );
  });

  it("moves to this device's branches when the machine goes offline", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch, localList } = setupDesktopApi(AUTHENTICATED);
    const { result } = renderHook(
      () => ({
        query: useBranchesPageData(),
        client: useBranchesQueryContext().queryClient,
      }),
      { wrapper: appCoreWrapper() }
    );

    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    await waitFor(() =>
      expect(result.current.query.analyticsPending).toBe(false)
    );
    const connectedClient = result.current.client;
    const connectedFetchCount = cloudApiFetch.mock.calls.length;

    act(() => {
      onlineManager.setOnline(false);
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
    });

    await waitFor(() => expect(localList).toHaveBeenCalled());
    expect(cloudApiFetch).toHaveBeenCalledTimes(connectedFetchCount);
    expect(result.current.client).toBe(connectedClient);
  });

  it("serves an uncached authenticated offline read from this device", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch, localList } = setupDesktopApi(AUTHENTICATED);
    const { result, rerender } = renderHook(
      ({ repo }: { repo: string }) => useBranchesPageData({ repo }),
      {
        initialProps: { repo: "closedloop-ai/closedloop-ai" },
        wrapper: appCoreWrapper(),
      }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.analyticsPending).toBe(false));
    const connectedFetchCount = cloudApiFetch.mock.calls.length;
    const connectedLocalCallCount = localList.mock.calls.length;

    act(() => {
      onlineManager.setOnline(false);
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    rerender({ repo: "closedloop-ai/other-repository" });

    await waitFor(() =>
      expect(localList.mock.calls.length).toBeGreaterThan(
        connectedLocalCallCount
      )
    );
    expect(cloudApiFetch).toHaveBeenCalledTimes(connectedFetchCount);
  });

  it("returns to the cloud source on reconnect", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch, localList } = setupDesktopApi(AUTHENTICATED);
    const { result } = renderHook(
      () => ({
        query: useBranchesPageData(),
        source: useBranchesDataSource(),
        client: useBranchesQueryContext().queryClient,
      }),
      { wrapper: appCoreWrapper() }
    );
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    await waitFor(() =>
      expect(result.current.query.analyticsPending).toBe(false)
    );
    const identityClient = result.current.client;
    const connectedFetchCount = cloudApiFetch.mock.calls.length;

    act(() => {
      onlineManager.setOnline(false);
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await waitFor(() => expect(localList).toHaveBeenCalled());
    expect(cloudApiFetch).toHaveBeenCalledTimes(connectedFetchCount);

    act(() => {
      onlineManager.setOnline(true);
      restoreOnline?.();
      restoreOnline = forceOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() =>
      expect(JSON.stringify(result.current.query.data?.list)).toBe(
        JSON.stringify(canonicalBranchListResponseFixture)
      )
    );
    expect(result.current.client).toBe(identityClient);
  });

  it("clears mounted Branch data on direct authenticated identity change", async () => {
    restoreOnline = forceOnline(true);
    const { push } = setupDesktopApi(AUTHENTICATED);
    const { result } = renderHook(
      () => ({
        query: useBranchesPageData(),
        source: useBranchesDataSource(),
        client: useBranchesQueryContext().queryClient,
      }),
      { wrapper: appCoreWrapper() }
    );
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    const branchClient = result.current.client;

    act(() =>
      push({
        status: DesktopAuthStatus.Authenticated,
        userId: "user-2",
        organizationId: "org-2",
      })
    );
    expect(result.current.query.data).toBeUndefined();
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.client).toBe(branchClient);
    expect(result.current.source.scope).toBe(HTTP_SCOPE);
    const scopes = branchClient
      .getQueryCache()
      .getAll()
      .map((query) => JSON.stringify(query.queryKey));
    expect(scopes.some((key) => key.includes("user-1"))).toBe(false);
    expect(scopes.some((key) => key.includes('desktop-cloud:[\\"user-2'))).toBe(
      true
    );
  });

  it("does not expose the previous identity through page-data placeholders while offline", async () => {
    restoreOnline = forceOnline(true);
    const { push } = setupDesktopApi(AUTHENTICATED);
    const pageDataSource = {
      scope: OVERRIDE_SCOPE,
      list: vi.fn(async () => canonicalBranchListResponseFixture),
      analytics: vi.fn(async () => ({})),
    } as unknown as BranchesDataSource;
    const { result } = renderHook(
      () => useBranchesPageData({}, { placeholderData: keepPreviousData }),
      { wrapper: appCoreWrapper(pageDataSource) }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.list).toEqual(
      canonicalBranchListResponseFixture
    );

    act(() => {
      onlineManager.setOnline(false);
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
      push({
        status: DesktopAuthStatus.Authenticated,
        userId: "user-2",
        organizationId: "org-2",
      });
    });

    await waitFor(() =>
      expect(result.current.data?.list).not.toEqual(
        canonicalBranchListResponseFixture
      )
    );
  });

  it("never exposes the first identity across sign-out then sign-in", async () => {
    restoreOnline = forceOnline(true);
    const { push } = setupDesktopApi(AUTHENTICATED);
    const { result } = renderHook(
      () => ({
        query: useBranchesPageData(),
        source: useBranchesDataSource(),
        branchClient: useBranchesQueryContext().queryClient,
        appClient: useQueryClient(),
      }),
      { wrapper: appCoreWrapper() }
    );
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    const branchClient = result.current.branchClient;
    expect(branchClient).not.toBe(result.current.appClient);

    act(() => push(SIGNED_OUT));
    await waitFor(() => expect(result.current.source.scope).toBe(LOCAL_SCOPE));
    expect(result.current.query.data).toBeUndefined();
    expect(result.current.branchClient).toBe(branchClient);

    act(() =>
      push({
        status: DesktopAuthStatus.Authenticated,
        userId: "user-2",
        organizationId: "org-2",
      })
    );
    expect(result.current.query.data).toBeUndefined();
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.branchClient).toBe(branchClient);
    const scopes = result.current.branchClient
      .getQueryCache()
      .getAll()
      .map((query) => JSON.stringify(query.queryKey));
    expect(scopes.some((key) => key.includes("user-1"))).toBe(false);
    expect(scopes.some((key) => key.includes('desktop-cloud:[\\"user-2'))).toBe(
      true
    );
  });

  describe("when the local and cloud stores disagree about one branch", () => {
    it("serves the cloud rows in Cloud mode even when this device is newer", async () => {
      restoreOnline = forceOnline(true);
      const { localList } = setupDesktopApi(AUTHENTICATED, {
        localItems: [localRow({ sessionIds: [LOCAL_ONLY_SESSION_ID] })],
      });
      const { result, rerender } = renderHook(
        ({ repo }: { repo?: string }) => ({
          query: useBranchesPageData(repo ? { repo } : undefined),
          source: useBranchesDataSource(),
        }),
        { initialProps: {}, wrapper: appCoreWrapper() }
      );
      await waitFor(() => expect(result.current.source.scope).toBe(HTTP_SCOPE));
      await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
      localList.mockClear();

      rerender({ repo: cloudRow.repoFullName });

      await waitFor(() =>
        expect(result.current.query.data?.list.items[0]?.artifactId).toBe(
          cloudRow.artifactId
        )
      );
      expect(result.current.query.data?.list.items[0]?.sessionIds).toEqual(
        cloudRow.sessionIds
      );
      expect(localList).not.toHaveBeenCalled();
    });

    it("serves this device's rows in Local mode even when the cloud is newer", async () => {
      restoreOnline = forceOnline(true);
      const { cloudApiFetch, localList } = setupDesktopApi(SIGNED_OUT, {
        localItems: [localRow({ sessionIds: [LOCAL_ONLY_SESSION_ID] })],
        cloudList: cloudNewerList(),
      });

      const { result } = renderHook(() => useBranchesPageData(), {
        wrapper: appCoreWrapper(),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(localList).toHaveBeenCalled();
      const items = result.current.data?.list.items ?? [];
      expect(items.map((item) => item.sessionIds)).toEqual([
        [LOCAL_ONLY_SESSION_ID],
      ]);
      expect(items.some((item) => Object.hasOwn(item, "artifactId"))).toBe(
        false
      );
      expect(cloudApiFetch).not.toHaveBeenCalled();
    });

    it("keeps a local branch with no linked sessions unkeyed and asks the cloud nothing", async () => {
      restoreOnline = forceOnline(true);
      const { cloudApiFetch } = setupDesktopApi(SIGNED_OUT, {
        localItems: [localRow({ sessionIds: [] })],
        cloudList: cloudNewerList(),
      });

      const { result } = renderHook(() => useBranchesPageData(), {
        wrapper: appCoreWrapper(),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const [item] = result.current.data?.list.items ?? [];
      expect(item?.sessionIds).toEqual([]);
      expect(item && Object.hasOwn(item, "artifactId")).toBe(false);
      expect(cloudApiFetch).not.toHaveBeenCalled();
    });
  });

  it("honors an override regardless of mode (test seam)", () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);

    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(overrideSource),
    });

    expect(result.current.scope).toBe(OVERRIDE_SCOPE);
  });

  it("defaults to the local source with no app-core mode provider", () => {
    setupDesktopApi(SIGNED_OUT);

    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: StandaloneWrapper,
    });

    expect(result.current.scope).toBe(LOCAL_SCOPE);
  });
});

const LOCAL_ONLY_SESSION_ID = "session-local-only";
const NEWER_ACTIVITY_AT = "2026-08-31T12:00:00.000Z";
const CLOUD_NEWER_ACTIVITY_AT = "2026-09-01T12:00:00.000Z";

const cloudRow = firstCloudRow();

function firstCloudRow(): BranchRow {
  const [row] = canonicalBranchListResponseFixture.items;
  if (!row) {
    throw new Error("canonicalBranchListResponseFixture has no row");
  }
  return row;
}

function cloudNewerList(): BranchListResponse {
  return {
    ...canonicalBranchListResponseFixture,
    items: [
      {
        ...cloudRow,
        lastActivityAt: CLOUD_NEWER_ACTIVITY_AT,
        sessionIds: [...cloudRow.sessionIds, "session-cloud-newer"],
      },
    ],
  };
}

function localRow(overrides: Pick<BranchRow, "sessionIds">): BranchRow {
  const {
    artifactId: _artifactId,
    canonicalProjection: _canonicalProjection,
    ...shared
  } = cloudRow;
  return {
    ...shared,
    id: encodeBranchId({
      repoFullName: cloudRow.repoFullName,
      branchName: cloudRow.branchName,
    }),
    lastActivityAt: NEWER_ACTIVITY_AT,
    ...overrides,
  };
}

const cloudRequestSchema = z.object({ path: z.string() });

describe("DesktopBranchesSource cloud list read", () => {
  it("sends the legacy filter params, not listQuery", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch } = setupDesktopApi(AUTHENTICATED, {
      cloudList: makeBranchServerPage(canonicalBranchListResponseFixture.items),
    });
    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(),
    });
    await waitFor(() => expect(result.current.scope).toBe(HTTP_SCOPE));

    await result.current.list({
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      names: ["feature/a"],
      sortKey: BranchListSortKey.Name,
      sortDir: BranchListSortDirection.Asc,
    });

    const calls: readonly (readonly unknown[])[] = cloudApiFetch.mock.calls;
    const listPaths = calls
      .map(
        ([request]) => cloudRequestSchema.safeParse(request).data?.path ?? ""
      )
      .filter(
        (path) =>
          path.startsWith("/branches?") &&
          path.includes(`pageMode=${BranchListPageMode.Server}`)
      );
    expect(listPaths.length).toBeGreaterThan(0);
    for (const path of listPaths) {
      expect(path).toContain("names=feature%2Fa");
      expect(path).not.toContain(LIST_QUERY_EXPRESSION_PARAM);
    }
  });

  // ISS-10386: the shared HTTP source the Desktop cloud read mounts echoes the
  // producer's snapshot on a complete-list continuation, as the web shell does.
  it("echoes the producer snapshot on a complete-list continuation", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch } = setupDesktopApi(AUTHENTICATED);
    const total = BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE + 1;
    const listPaths: string[] = [];
    cloudApiFetch.mockImplementation((request: unknown) => {
      const path = cloudRequestSchema.parse(request).path;
      listPaths.push(path);
      const offset = Number(
        new URL(path, "https://closedloop.test").searchParams.get("offset")
      );
      const count = Math.min(
        BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE,
        total - offset
      );
      const page: BranchListResponse = {
        items: Array.from({ length: count }, (_, index) => ({
          ...cloudRow,
          id: `branch-${offset + index}`,
        })),
        total,
        viewerScope: BranchViewerScope.Organization,
        hasMore: offset + count < total,
        listSnapshot: PRODUCER_LIST_SNAPSHOT,
      };
      return Promise.resolve({
        kind: "response" as const,
        status: 200,
        statusText: "OK",
        headers: [["content-type", "application/json"]] as [string, string][],
        bodyText: JSON.stringify({ success: true, data: page }),
      });
    });
    const { result } = renderHook(() => useBranchesDataSource(), {
      wrapper: appCoreWrapper(),
    });
    await waitFor(() => expect(result.current.scope).toBe(HTTP_SCOPE));

    const list = await result.current.list({});

    expect(list.items).toHaveLength(total);
    const snapshots = listPaths.map((path) =>
      new URL(path, "https://closedloop.test").searchParams.get("listSnapshot")
    );
    expect(snapshots).toEqual([null, PRODUCER_LIST_SNAPSHOT]);
  });
});

const PRODUCER_LIST_SNAPSHOT = "producer-snapshot-token";
