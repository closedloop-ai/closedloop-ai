import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type {
  TraceComment,
  TraceCommentTarget,
} from "@repo/api/src/types/comment";
import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  TraceCommentKind,
} from "@repo/api/src/types/comment";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import {
  useAgentComponentsDataSource,
  useAgentSessionsDataSource,
} from "@repo/app/agents/data-source/provider";
import { useTraceCommentsDataSource } from "@repo/app/agents/data-source/trace-comments-provider";
import { agentSessionKeys } from "@repo/app/agents/hooks/agent-session-keys";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudApiFetchResult } from "../../shared/cloud-api-fetch-contract";
import { DesktopAuthStatus } from "../../shared/contracts";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import { DESKTOP_SESSIONS_LIST_REFETCH_INTERVAL_MS } from "../shared-agent-sessions/sessions-list-poll-defaults";
import type { DesktopAuthState } from "../types/desktop-api";

type AuthStateListener = (state: DesktopAuthState) => void;

const SIGNED_OUT: DesktopAuthState = {
  status: DesktopAuthStatus.SignedOut,
  userId: null,
  organizationId: null,
};
const USER_1_ID = "user-1";
const USER_2_ID = "user-2";
const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: USER_1_ID,
  organizationId: "org-1",
};
const _AUTHENTICATED_USER_2: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: USER_2_ID,
  organizationId: "org-1",
};

const LOCAL_SCOPE = "local";
const TRACE_COMMENTS_HTTP_SCOPE = "http";
const COMPONENTS_LOCAL_SCOPE = "agent-components:local";
const COMPONENTS_HTTP_SCOPE = "agent-components:http";
const WEB_DEFAULT_STALE_TIME_MS = 60 * 1000;
const DESKTOP_CLOUD_PRIMARY_SCOPE_PATTERN = /^desktop-cloud-primary:/;

const TRACE_TARGET: TraceCommentTarget = {
  type: CommentTargetType.Session,
  id: "session-1",
};

function makeStoredComment(
  target: TraceCommentTarget,
  body: string,
  id = "comment-local-1"
): TraceComment {
  const now = new Date().toISOString();
  return {
    id,
    threadId: "thread-1",
    target,
    artifactId: "artifact-1",
    surface: CommentSurface.SessionDetail,
    kind: TraceCommentKind.Comment,
    status: ThreadStatus.Open,
    resolvedAt: null,
    resolvedById: null,
    resolvedByName: null,
    resolvedByAvatarUrl: null,
    anchor: {
      traceId: "trace-1",
      turnId: "turn-1",
      row: 0,
      selectedText: "",
      sourceText: "",
      startOffset: 0,
      endOffset: 0,
    },
    body,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    authorId: "user-1",
    authorName: null,
    authorAvatarUrl: null,
    canEdit: true,
    canDelete: true,
    replies: [],
  };
}

function cloudResponseData(
  method: string
): TraceComment[] | { deleted: true } | TraceComment {
  if (method === "GET") {
    return [];
  }
  if (method === "DELETE") {
    return { deleted: true };
  }
  return makeStoredComment(TRACE_TARGET, "cloud", "comment-cloud-1");
}

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

type CloudApiFetchCall = {
  path: string;
  method: string;
  body?: string;
};

function setupDesktopApi(
  initial: DesktopAuthState,
  options: {
    failCloudSessionList?: boolean;
  } = {}
) {
  const listeners = new Set<AuthStateListener>();
  let currentAuth = initial;
  let failCloudSessionList = options.failCloudSessionList === true;
  const cloudApiFetchCalls: CloudApiFetchCall[] = [];
  const localList = vi.fn(async () => ({
    items: [
      createAgentSessionListItemFixture({
        externalSessionId: "local-fallback-session",
        id: "local-fallback-session",
      }),
    ],
    total: 1,
    viewerScope: AgentSessionViewerScope.Self,
  }));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(currentAuth)),
      onDesktopAuthStateChanged: vi.fn((cb: AuthStateListener) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      }),
      getDesktopFeatureFlags: vi.fn(() =>
        Promise.resolve(featureFlagAssignment(currentAuth))
      ),
      getE2eSeededFeatureFlags: vi.fn(() => Promise.resolve(null)),
      cloudApiFetch: vi.fn(
        (req: { path: string; method?: string; body?: string }) => {
          const method = (req.method ?? "GET").toUpperCase();
          cloudApiFetchCalls.push({ path: req.path, method, body: req.body });
          if (
            failCloudSessionList &&
            method === "GET" &&
            req.path.startsWith("/agent-sessions?")
          ) {
            return Promise.resolve(
              cloudApiResponse(
                503,
                "Service Unavailable",
                JSON.stringify({ message: "cloud unavailable" })
              )
            );
          }
          const responseData = isCloudSessionsListRequest(req.path, method)
            ? {
                items: [
                  createAgentSessionListItemFixture({
                    externalSessionId: "cloud-session",
                    id: "cloud-session",
                  }),
                ],
                total: 1,
                viewerScope: AgentSessionViewerScope.Organization,
              }
            : cloudResponseData(method);
          const bodyText = JSON.stringify({
            success: true,
            data: responseData,
          });
          return Promise.resolve(cloudApiResponse(200, "OK", bodyText));
        }
      ),
      agentSessionsApi: {
        analytics: vi.fn(async () => ({
          byAgentType: [],
          byProject: [],
          byRepository: [],
          byTool: [],
          viewerScope: AgentSessionViewerScope.Self,
        })),
        detail: vi.fn(async () => null),
        list: localList,
        usage: vi.fn(async () => null),
      },
      db: {
        listAgentComponents: vi.fn(async () => ({ items: [], total: 0 })),
        getAgentComponentDetail: vi.fn(async () => null),
      },
    },
  });
  return {
    push: (state: DesktopAuthState) => {
      currentAuth = state;
      for (const cb of listeners) {
        cb(state);
      }
    },
    cloudApiFetchCalls,
    localList,
    setFailCloudSessionList: (fail: boolean) => {
      failCloudSessionList = fail;
    },
  };
}

function featureFlagAssignment(
  auth: DesktopAuthState
): DesktopFeatureFlagAssignment | null {
  if (auth.status !== DesktopAuthStatus.Authenticated || !auth.userId) {
    return null;
  }
  return {
    flags: {},
    resolved: true,
    userId: auth.userId,
  };
}

function cloudApiResponse(
  status: number,
  statusText: string,
  bodyText: string
): CloudApiFetchResult {
  return {
    kind: "response",
    status,
    statusText,
    headers: [["content-type", "application/json"]],
    bodyText,
  };
}

function isCloudSessionsListRequest(path: string, method: string): boolean {
  return (
    method === "GET" &&
    (path === "/agent-sessions" || path.startsWith("/agent-sessions?"))
  );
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
  vi.restoreAllMocks();
  restoreOnline?.();
  restoreOnline = null;
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

function renderProbe() {
  return renderHook(
    () => ({
      client: useQueryClient(),
      auth: useDesktopAuth(),
      source: useAgentSessionsDataSource(),
      traceComments: useTraceCommentsDataSource(),
    }),
    { wrapper: DesktopAppCoreProvider }
  );
}

function _renderSessionsListProbe() {
  return renderHook(
    () => ({
      client: useQueryClient(),
      query: useAgentSessions(
        { limit: 25, offset: 0 },
        { retry: false, staleTime: Number.POSITIVE_INFINITY }
      ),
      source: useAgentSessionsDataSource(),
    }),
    { wrapper: DesktopAppCoreProvider }
  );
}

describe("DesktopAppCoreProvider mode selection", () => {
  it("signed out runs the local source under the push + poll-fallback model", async () => {
    setupDesktopApi(SIGNED_OUT);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(DesktopAuthStatus.SignedOut)
    );

    expect(result.current.source.scope).toBe(LOCAL_SCOPE);
    expect(result.current.traceComments.scope).toBe(TRACE_COMMENTS_HTTP_SCOPE);
    const queries = result.current.client.getDefaultOptions().queries;
    expect(queries?.staleTime).toBe(Number.POSITIVE_INFINITY);
    expect(queries?.refetchOnWindowFocus).toBe(false);
    expect(queries?.refetchOnReconnect).toBe(false);
    expect(queries?.networkMode).toBe("always");
    expect(
      result.current.client.getDefaultOptions().mutations?.networkMode
    ).toBe("always");
    const listKey = agentSessionKeys.lists();
    const listInterval =
      result.current.client.getQueryDefaults(listKey)?.refetchInterval;
    expect(typeof listInterval).toBe("function");
    if (typeof listInterval !== "function") {
      throw new Error("Expected a service-aware Sessions list interval");
    }
    const listQuery = result.current.client
      .getQueryCache()
      .build(result.current.client, {
        queryFn: () => Promise.resolve([]),
        queryKey: listKey,
      });
    expect(listInterval(listQuery)).toBe(
      DESKTOP_SESSIONS_LIST_REFETCH_INTERVAL_MS
    );
  });

  it("authenticated + online runs the cloud-primary source under the refetch model", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );

    expect(result.current.source.scope).toMatch(
      DESKTOP_CLOUD_PRIMARY_SCOPE_PATTERN
    );
    expect(result.current.traceComments.scope).toBe(TRACE_COMMENTS_HTTP_SCOPE);
    const queries = result.current.client.getDefaultOptions().queries;
    expect(queries?.refetchOnWindowFocus).toBe(true);
    expect(queries?.refetchOnReconnect).toBe(false);
    expect(queries?.networkMode).toBeUndefined();
    expect(
      result.current.client.getDefaultOptions().mutations?.networkMode
    ).toBeUndefined();
    expect(queries?.staleTime).toBe(WEB_DEFAULT_STALE_TIME_MS);
    expect(
      result.current.client.getQueryDefaults(agentSessionKeys.lists())
        ?.refetchInterval
    ).toBeUndefined();
  });

  it("falls back to the local source when the cloud list read fails", async () => {
    restoreOnline = forceOnline(true);
    const { localList } = setupDesktopApi(AUTHENTICATED, {
      failCloudSessionList: true,
    });
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );
    await waitFor(async () => {
      await expect(
        result.current.source.list({ limit: 25, offset: 0 })
      ).resolves.toMatchObject({
        items: [{ id: "local-fallback-session" }],
      });
    });
    expect(localList).toHaveBeenCalled();
  });

  it("authenticated but offline degrades to the local source (AC-3.3)", async () => {
    restoreOnline = forceOnline(false);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );

    expect(result.current.source.scope).toBe(LOCAL_SCOPE);
    expect(result.current.traceComments.scope).toBe(TRACE_COMMENTS_HTTP_SCOPE);
    expect(result.current.client.getDefaultOptions().queries?.staleTime).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it("swaps the source and the client when a sign-in flips the mode", async () => {
    restoreOnline = forceOnline(true);
    const { push } = setupDesktopApi(SIGNED_OUT);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(DesktopAuthStatus.SignedOut)
    );
    const localClient = result.current.client;
    expect(result.current.source.scope).toBe(LOCAL_SCOPE);
    expect(result.current.traceComments.scope).toBe(TRACE_COMMENTS_HTTP_SCOPE);

    act(() => push(AUTHENTICATED));

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );
    expect(result.current.client).not.toBe(localClient);
    expect(result.current.source.scope).toMatch(
      DESKTOP_CLOUD_PRIMARY_SCOPE_PATTERN
    );
    expect(result.current.traceComments.scope).toBe(TRACE_COMMENTS_HTTP_SCOPE);
  });

  it("a connectivity loss degrades an authenticated session to local and drops the cloud cache (AC-3.3)", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );
    expect(result.current.source.scope).toMatch(
      DESKTOP_CLOUD_PRIMARY_SCOPE_PATTERN
    );
    const cloudClient = result.current.client;

    cloudClient.setQueryData(agentSessionKeys.lists(), {
      items: [{ id: "teammate-row" }],
      total: 1,
    });
    expect(cloudClient.getQueryData(agentSessionKeys.lists())).toBeDefined();

    act(() => {
      restoreOnline?.();
      restoreOnline = forceOnline(false);
      window.dispatchEvent(new Event("offline"));
    });

    await waitFor(() => expect(result.current.source.scope).toBe(LOCAL_SCOPE));
    expect(result.current.client).not.toBe(cloudClient);
    expect(
      result.current.client.getQueryData(agentSessionKeys.lists())
    ).toBeUndefined();
    expect(result.current.client.getDefaultOptions().queries?.staleTime).toBe(
      Number.POSITIVE_INFINITY
    );
  });

  it("regaining connectivity returns an authenticated session to the cloud source", async () => {
    restoreOnline = forceOnline(false);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );
    expect(result.current.source.scope).toBe(LOCAL_SCOPE);
    const offlineClient = result.current.client;

    act(() => {
      restoreOnline?.();
      restoreOnline = forceOnline(true);
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() =>
      expect(result.current.source.scope).toMatch(
        DESKTOP_CLOUD_PRIMARY_SCOPE_PATTERN
      )
    );
    expect(result.current.client).not.toBe(offlineClient);
  });

  it.each([
    { mode: "signed out", auth: SIGNED_OUT, online: true },
    { mode: "authenticated but offline", auth: AUTHENTICATED, online: false },
    { mode: "authenticated + online", auth: AUTHENTICATED, online: true },
  ])(
    "routes every trace-comment WRITE to the org over the HTTP bridge when $mode",
    async ({ auth, online }) => {
      restoreOnline = forceOnline(online);
      const { cloudApiFetchCalls } = setupDesktopApi(auth);
      const { result } = renderProbe();

      await waitFor(() =>
        expect(result.current.auth.state.status).toBe(auth.status)
      );
      expect(result.current.traceComments.scope).toBe(
        TRACE_COMMENTS_HTTP_SCOPE
      );

      const source = result.current.traceComments;
      const base = "/agent-sessions/session-1/trace-comments";

      await expect(
        source.create(TRACE_TARGET, {
          anchor: makeStoredComment(TRACE_TARGET, "x").anchor,
          body: "hello",
        })
      ).resolves.toBeDefined();
      await expect(
        source.reply(TRACE_TARGET, "comment-1", { body: "re" })
      ).resolves.toBeDefined();
      await expect(
        source.update(TRACE_TARGET, "comment-1", { body: "edit" })
      ).resolves.toBeDefined();
      await expect(
        source.delete(TRACE_TARGET, "comment-1")
      ).resolves.toBeDefined();

      const writeCalls = cloudApiFetchCalls.filter(
        (call) => call.method !== "GET"
      );
      expect(writeCalls).toEqual([
        { path: base, method: "POST", body: expect.any(String) },
        {
          path: `${base}/comment-1/replies`,
          method: "POST",
          body: expect.any(String),
        },
        {
          path: `${base}/comment-1`,
          method: "PATCH",
          body: expect.any(String),
        },
        { path: `${base}/comment-1`, method: "DELETE", body: undefined },
      ]);
    }
  );
});

describe("DesktopAppCoreProvider agent-components source selection", () => {
  function renderComponentsProbe() {
    return renderHook(
      () => ({
        auth: useDesktopAuth(),
        source: useAgentComponentsDataSource(),
      }),
      { wrapper: DesktopAppCoreProvider }
    );
  }

  it("signed out reads the local agent-components source", async () => {
    setupDesktopApi(SIGNED_OUT);
    const { result } = renderComponentsProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(DesktopAuthStatus.SignedOut)
    );

    expect(result.current.source.scope).toBe(COMPONENTS_LOCAL_SCOPE);
  });

  it("authenticated + online reads the org-wide HTTP agent-components source", async () => {
    restoreOnline = forceOnline(true);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderComponentsProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );

    expect(result.current.source.scope).toBe(COMPONENTS_HTTP_SCOPE);
  });

  it("authenticated but offline degrades to the local agent-components source", async () => {
    restoreOnline = forceOnline(false);
    setupDesktopApi(AUTHENTICATED);
    const { result } = renderComponentsProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(
        DesktopAuthStatus.Authenticated
      )
    );

    expect(result.current.source.scope).toBe(COMPONENTS_LOCAL_SCOPE);
  });

  it("swaps the agent-components source when a sign-in flips the mode", async () => {
    restoreOnline = forceOnline(true);
    const { push } = setupDesktopApi(SIGNED_OUT);
    const { result } = renderComponentsProbe();

    await waitFor(() =>
      expect(result.current.auth.state.status).toBe(DesktopAuthStatus.SignedOut)
    );
    expect(result.current.source.scope).toBe(COMPONENTS_LOCAL_SCOPE);

    act(() => push(AUTHENTICATED));

    await waitFor(() =>
      expect(result.current.source.scope).toBe(COMPONENTS_HTTP_SCOPE)
    );
  });
});
