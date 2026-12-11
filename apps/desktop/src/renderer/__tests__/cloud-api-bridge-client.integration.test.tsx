import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadPage,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { LONG_RUNNING_API_TIMEOUT_MS } from "@repo/api/src/types/long-running-api-timeout";
import { InvocationEvidenceList } from "@repo/app/agents/components/workspace/invocation-evidence-list";
import { ApiError } from "@repo/app/shared/api/api-error";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { shouldRetryQuery } from "@repo/app/shared/query/query-client";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudApiFetchErrorReason,
  type CloudApiFetchResult,
  DESKTOP_AUTH_TOKEN_SENTINEL,
} from "../../shared/cloud-api-fetch-contract";
import { DesktopAuthStatus } from "../../shared/contracts";
import { createDesktopCloudApiAdapter } from "../shared-agent-sessions/cloud-api-adapter";
import {
  DesktopAuthProvider,
  useDesktopAuth,
} from "../shared-agent-sessions/desktop-auth-provider";
import type { DesktopAuthState } from "../types/desktop-api";

const RE_BRIDGED_INVOCATION = /^bridged-invocation-\d$/;

const AUTHENTICATED: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

let cloudApiFetch: ReturnType<typeof vi.fn>;

function setupDesktopApi() {
  cloudApiFetch = vi.fn();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(AUTHENTICATED)),
      onDesktopAuthStateChanged: vi.fn(() => () => undefined),
      cloudApiFetch,
    },
  });
}

function respondWith(bodyText: string, status = 200): CloudApiFetchResult {
  return {
    kind: "response",
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: [["content-type", "application/json"]],
    bodyText,
  };
}

function invocationReadPage(): AgentComponentInvocationReadPage {
  const row = (
    suffix: string,
    invokedAt: string
  ): AgentComponentInvocationReadRow => ({
    anchor: {
      eventId: `event-${suffix}`,
      kind: AgentComponentInvocationAnchorKind.Event,
    },
    componentKey: "review",
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    externalInvocationId: `toolu_${suffix}`,
    externalSessionId: `external-session-${suffix}`,
    id: `invocation-${suffix}`,
    invokedAt,
    kind: AgentComponentInvocationKind.Skill,
    normalizedName: `bridged-invocation-${suffix}`,
    relationship: AgentComponentInvocationRelationship.Associated,
    sequence: Number(suffix),
    sessionId: `session-${suffix}`,
    sourceSessionId: `external-session-${suffix}`,
    status: AgentComponentInvocationAttributionStatus.Matched,
  });
  return {
    ambiguousCount: 0,
    hasMore: false,
    items: [
      row("1", "2026-01-01T03:04:05.000Z"),
      row("2", "2026-01-02T03:04:05.000Z"),
    ],
    total: 2,
    unmatchedCount: 0,
  };
}

function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <DesktopAuthProvider>
      <ApiAdapterProvider
        adapter={createDesktopCloudApiAdapter(window.desktopApi)}
      >
        {children}
      </ApiAdapterProvider>
    </DesktopAuthProvider>
  );
}

async function renderAuthenticatedClient() {
  const { result } = renderHook(
    () => ({ client: useApiClient(), auth: useDesktopAuth() }),
    { wrapper: Wrapper }
  );
  await waitFor(() =>
    expect(result.current.auth.state.status).toBe(
      DesktopAuthStatus.Authenticated
    )
  );
  return result;
}

describe("cloud-API bridge through the shared useApiClient (PLN-1138 D-G)", () => {
  beforeEach(() => {
    setupDesktopApi();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("unwraps the ApiResult envelope and revives ISO dates as Date objects", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(
        JSON.stringify({
          success: true,
          data: { id: "s1", createdAt: "2026-01-02T03:04:05.000Z" },
        })
      )
    );
    const result = await renderAuthenticatedClient();

    const data = await result.current.client.get<{
      id: string;
      createdAt: Date;
    }>("/documents/s1");

    expect(data.id).toBe("s1");
    expect(data.createdAt).toBeInstanceOf(Date);
    expect(data.createdAt.toISOString()).toBe("2026-01-02T03:04:05.000Z");
  });

  it("surfaces the retired room-auth 410 as an ApiError, not a crash (PRD-837 decisions 4/5)", async () => {
    cloudApiFetch.mockResolvedValue(respondWith("", 410));
    const result = await renderAuthenticatedClient();

    const error = await result.current.client
      .postRaw<{ token: string }>("/collaboration/auth", {
        room: "org-1:artifact:DOC-1",
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 410 });
  });

  it("scopes revival to the endpoint, exactly as web does (ISS-6208)", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(
        JSON.stringify({
          success: true,
          data: { id: "s1", createdAt: "2026-01-02T03:04:05.000Z" },
        })
      )
    );
    const result = await renderAuthenticatedClient();

    const data = await result.current.client.get<{
      id: string;
      createdAt: string;
    }>("/agent-sessions/s1");

    expect(typeof data.createdAt).toBe("string");
    expect(data.createdAt).toBe("2026-01-02T03:04:05.000Z");
  });

  it("leaves a contract-`string` timestamp as a string, exactly as web does (ISS-5771)", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(
        JSON.stringify({
          success: true,
          data: invocationReadPage(),
        })
      )
    );
    const result = await renderAuthenticatedClient();

    const page =
      await result.current.client.get<AgentComponentInvocationReadPage>(
        "/agent-components/c1/invocations"
      );

    expect(typeof page.items[0].invokedAt).toBe("string");

    const navigation = createMemoryNavigation({
      initialPath: "/agents",
      orgSlug: "org-1",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InvocationEvidenceList page={page} />
      </NavigationProvider>
    );

    const names = screen
      .getAllByText(RE_BRIDGED_INVOCATION)
      .map((node) => node.textContent);
    expect(names).toEqual(["bridged-invocation-2", "bridged-invocation-1"]);
  });

  it("maps a transport (network-error) result to ApiError with status 0", async () => {
    cloudApiFetch.mockResolvedValue({
      kind: "network-error",
      message: "connection refused",
    } satisfies CloudApiFetchResult);
    const result = await renderAuthenticatedClient();

    const error = await result.current.client
      .get("/agent-sessions/s1")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
  });

  it("maps a main-classified deadline expiry to the client's timeout error", async () => {
    cloudApiFetch.mockResolvedValue({
      kind: "network-error",
      message: "The operation was aborted due to timeout",
      reason: CloudApiFetchErrorReason.Timeout,
    } satisfies CloudApiFetchResult);
    const result = await renderAuthenticatedClient();

    const error = await result.current.client
      .get("/agent-sessions/s1")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).isTimeout()).toBe(true);
    expect((error as ApiError).status).toBe(0);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("maps an HTTP error status to ApiError carrying that status and message", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(
        JSON.stringify({ success: false, error: "You do not have access" }),
        403
      )
    );
    const result = await renderAuthenticatedClient();

    const error = await result.current.client
      .get("/agent-sessions/s1")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
    expect((error as ApiError).message).toBe("You do not have access");
  });

  it("never marshals the auth sentinel or an Authorization header across the bridge", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(JSON.stringify({ success: true, data: {} }))
    );
    const result = await renderAuthenticatedClient();

    await result.current.client.get("/agent-sessions/s1");

    const request = cloudApiFetch.mock.calls[0][0];
    expect(JSON.stringify(request)).not.toContain(DESKTOP_AUTH_TOKEN_SENTINEL);
    const headerKeys = Object.keys(request.headers ?? {}).map((key) =>
      key.toLowerCase()
    );
    expect(headerKeys).not.toContain("authorization");
    expect(request.path).toBe("/agent-sessions/s1");
    expect(request.method ?? "GET").toBe("GET");
  });

  it("carries a call site's deadline all the way to the bridge request", async () => {
    cloudApiFetch.mockResolvedValue(
      respondWith(JSON.stringify({ success: true, data: {} }))
    );
    const result = await renderAuthenticatedClient();
    vi.useFakeTimers();

    await result.current.client.get("/agent-sessions", {
      timeoutMs: LONG_RUNNING_API_TIMEOUT_MS,
    });
    expect(cloudApiFetch.mock.calls[0][0].timeoutMs).toBe(
      LONG_RUNNING_API_TIMEOUT_MS
    );

    await result.current.client.get("/agent-sessions");
    expect(cloudApiFetch.mock.calls[1][0].timeoutMs).toBe(
      DEFAULT_API_TIMEOUT_MS
    );
  });
});
