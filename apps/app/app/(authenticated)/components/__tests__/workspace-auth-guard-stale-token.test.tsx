import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import type { AuthTokenOptions } from "@repo/app/shared/auth/auth-adapter";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { clearAuthRejection } from "@repo/app/shared/query/auth-rejection-store";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceAuthGuard } from "../workspace-auth-guard";

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: vi.fn(() => Promise.resolve()) }),
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const TEST_ORIGIN = "https://api.test";
const STALE_TOKEN = "stale-token";
const FRESH_TOKEN = "fresh-token";
const WORKSPACE_TEXT = "workspace content";
const WIDGET_TEXT = "widget loaded";
const WIDGET_ERROR_TEXT = "widget access denied";
const SESSION_EXPIRED_RE = /session expired/i;

type TokenSource = (options?: AuthTokenOptions) => Promise<string | null>;

describe("WorkspaceAuthGuard against a stale token (ISS-9701)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    clearAuthRejection();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("renders the workspace when a stale token is refreshed and the retry succeeds", async () => {
    const getToken = createTokenSource();
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      Promise.resolve(
        authorizationOf(init) === `Bearer ${FRESH_TOKEN}`
          ? jsonResponse({ success: true, data: { id: "u1" } })
          : errorResponse(401, "Unauthorized")
      )
    );

    renderGuardedWorkspace(getToken);

    expect(await screen.findByText(WORKSPACE_TEXT)).toBeTruthy();
    expect(await screen.findByText(WIDGET_TEXT)).toBeTruthy();
    expect(screen.queryByText(SESSION_EXPIRED_RE)).toBeNull();
    expect(forceRefreshCallCount(getToken)).toBeGreaterThan(0);
  });

  it("still renders the session-expired card when the refresh cannot save the session", async () => {
    const getToken = createTokenSource();
    fetchMock.mockImplementation(() =>
      Promise.resolve(errorResponse(401, "Unauthorized"))
    );

    renderGuardedWorkspace(getToken);

    expect(await screen.findByText(SESSION_EXPIRED_RE)).toBeTruthy();
    expect(forceRefreshCallCount(getToken)).toBeGreaterThan(0);
    expect(screen.queryByText(WORKSPACE_TEXT)).toBeNull();
  });

  it("leaves a bare 403 to the failing surface's own error state (ISS-5095)", async () => {
    const getToken = createTokenSource();
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith("/me")
          ? jsonResponse({ success: true, data: { id: "u1" } })
          : errorResponse(403, "Forbidden")
      )
    );

    renderGuardedWorkspace(getToken);

    expect(await screen.findByText(WIDGET_ERROR_TEXT)).toBeTruthy();
    expect(screen.getByText(WORKSPACE_TEXT)).toBeTruthy();
    expect(screen.queryByText(SESSION_EXPIRED_RE)).toBeNull();
    expect(forceRefreshCallCount(getToken)).toBe(0);
  });
});

function Widget() {
  const apiClient = useApiClient();
  const { data, isError } = useQuery({
    queryKey: ["widget"],
    queryFn: () => apiClient.get<{ id: string }>("/teams/t1/repositories"),
  });
  if (isError) {
    return <div>{WIDGET_ERROR_TEXT}</div>;
  }
  return data ? <div>{WIDGET_TEXT}</div> : null;
}

function renderGuardedWorkspace(getToken: TokenSource) {
  return render(
    <QueryClientProvider client={makeQueryClient()}>
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ getToken })}>
        <ApiAdapterProvider adapter={{ resolveApiOrigin: () => TEST_ORIGIN }}>
          <WorkspaceAuthGuard>
            <div>{WORKSPACE_TEXT}</div>
            <Widget />
          </WorkspaceAuthGuard>
        </ApiAdapterProvider>
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}

function createTokenSource() {
  return vi
    .fn<TokenSource>()
    .mockImplementation((options) =>
      Promise.resolve(options?.forceRefresh ? FRESH_TOKEN : STALE_TOKEN)
    );
}

function forceRefreshCallCount(getToken: {
  mock: { calls: [AuthTokenOptions?][] };
}): number {
  return getToken.mock.calls.filter(
    ([options]) => options?.forceRefresh === true
  ).length;
}

function authorizationOf(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function errorResponse(status: number, error: string): Response {
  return jsonResponse({ success: false, error }, { status });
}
