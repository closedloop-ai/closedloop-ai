import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthAdapter, AuthTokenOptions } from "../../auth/auth-adapter";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import {
  AuthRejectionReason,
  classifyAuthRejection,
} from "../../query/auth-rejection-store";
import type { ApiAdapter } from "../api-adapter";
import { ApiError } from "../api-error";
import { ApiAdapterProvider } from "../provider";
import { useApiClient } from "../use-api-client";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const TEST_ORIGIN = "https://api.test";
const STALE_TOKEN = "stale-token";
const FRESH_TOKEN = "fresh-token";
const SHORT_DEADLINE_MS = 5000;

type TokenSource = (options?: AuthTokenOptions) => Promise<string | null>;

describe("useApiClient stale-token refresh (ISS-9701)", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("retries a 401 once with a freshly minted token and succeeds", async () => {
    const getToken = createTokenSource();
    fetchMock
      .mockResolvedValueOnce(unauthorizedResponse())
      .mockResolvedValueOnce(
        jsonResponse({ success: true, data: { ok: true } })
      );
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    await expect(result.current.get("/things")).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authorizationHeaderAt(0)).toBe(`Bearer ${STALE_TOKEN}`);
    expect(authorizationHeaderAt(1)).toBe(`Bearer ${FRESH_TOKEN}`);
    expect(forceRefreshCallCount(getToken)).toBe(1);
  });

  it("surfaces a second 401 as a terminal error, with no further retry", async () => {
    const getToken = createTokenSource();
    fetchMock.mockImplementation(() => Promise.resolve(unauthorizedResponse()));
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    const error = await result.current.get("/things").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(forceRefreshCallCount(getToken)).toBe(1);
  });

  it("does not retry when the refresh yields no token", async () => {
    const getToken = vi
      .fn<TokenSource>()
      .mockImplementation((options) =>
        Promise.resolve(options?.forceRefresh ? null : STALE_TOKEN)
      );
    fetchMock.mockImplementation(() => Promise.resolve(unauthorizedResponse()));
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    const error = await result.current.get("/things").catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(forceRefreshCallCount(getToken)).toBe(1);
  });

  it("never refreshes or retries a bare 403 (ISS-5095 regression guard)", async () => {
    const getToken = createTokenSource();
    fetchMock.mockResolvedValue(
      jsonResponse({ success: false, error: "Forbidden" }, { status: 403 })
    );
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    const error = await result.current
      .get("/teams/t1/repositories")
      .catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(forceRefreshCallCount(getToken)).toBe(0);
  });

  it("coalesces concurrent 401s into a single refresh (no retry storm)", async () => {
    let releaseRefresh: (token: string) => void = () => {};
    const refreshed = new Promise<string>((resolve) => {
      releaseRefresh = resolve;
    });
    const getToken = vi
      .fn<TokenSource>()
      .mockImplementation((options) =>
        options?.forceRefresh ? refreshed : Promise.resolve(STALE_TOKEN)
      );
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      Promise.resolve(
        authorizationOf(init) === `Bearer ${FRESH_TOKEN}`
          ? jsonResponse({ success: true, data: { ok: true } })
          : unauthorizedResponse()
      )
    );
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    const pending = [
      result.current.get("/a"),
      result.current.get("/b"),
      result.current.get("/c"),
    ];
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(forceRefreshCallCount(getToken)).toBe(1);

    releaseRefresh(FRESH_TOKEN);

    await expect(Promise.all(pending)).resolves.toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(forceRefreshCallCount(getToken)).toBe(1);
  });

  it("reuses the recovery for a 401 that lands after an earlier request already refreshed", async () => {
    const getToken = createMintingTokenSource();
    const lateUnauthorized = deferredResponse();
    let staleRequests = 0;
    fetchMock.mockImplementation((url: string, init: RequestInit) => {
      if (authorizationOf(init) !== `Bearer ${STALE_TOKEN}`) {
        return Promise.resolve(
          jsonResponse({ success: true, data: { ok: true } })
        );
      }
      staleRequests += 1;
      return url.endsWith("/late")
        ? lateUnauthorized.promise
        : Promise.resolve(unauthorizedResponse());
    });
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    const early = result.current.get("/early");
    const late = result.current.get("/late");
    await waitFor(() => expect(staleRequests).toBe(2));

    await expect(early).resolves.toEqual({ ok: true });
    expect(forceRefreshCallCount(getToken)).toBe(1);

    lateUnauthorized.resolve(unauthorizedResponse());

    await expect(late).resolves.toEqual({ ok: true });
    expect(forceRefreshCallCount(getToken)).toBe(1);
    expect(authorizationOf(lastRequestInitFor("/late"))).toBe(
      `Bearer ${FRESH_TOKEN}`
    );
  });

  it("still refreshes when the token that was already refreshed is itself rejected", async () => {
    const getToken = createMintingTokenSource();
    const rejected = new Set<string>([STALE_TOKEN, FRESH_TOKEN]);
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const bearer = authorizationOf(init) ?? "";
      return Promise.resolve(
        rejected.has(bearer.replace("Bearer ", ""))
          ? unauthorizedResponse()
          : jsonResponse({ success: true, data: { ok: true } })
      );
    });
    const { result } = renderHook(() => useApiClient(), {
      wrapper: createAdapterWrapper(getToken),
    });

    await expect(result.current.get("/first")).rejects.toBeInstanceOf(ApiError);
    expect(forceRefreshCallCount(getToken)).toBe(1);

    await expect(result.current.get("/second")).resolves.toEqual({ ok: true });
    expect(forceRefreshCallCount(getToken)).toBe(2);
  });

  it("surfaces the server's 401 when the deadline expires during the refresh", async () => {
    vi.useFakeTimers();
    try {
      const getToken = vi
        .fn<TokenSource>()
        .mockImplementation((options) =>
          options?.forceRefresh
            ? new Promise<string>(() => {})
            : Promise.resolve(STALE_TOKEN)
        );
      fetchMock.mockImplementation((_url: string, init: RequestInit) =>
        Promise.resolve(abortableUnauthorizedResponse(init))
      );
      const { result } = renderHook(() => useApiClient(), {
        wrapper: createAdapterWrapper(getToken),
      });

      const pending = result.current
        .get("/things", { timeoutMs: SHORT_DEADLINE_MS })
        .catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(SHORT_DEADLINE_MS);
      const error = await pending;

      expect(forceRefreshCallCount(getToken)).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
      expect((error as ApiError).isTimeout()).toBe(false);
      expect(classifyAuthRejection(error)).toBe(
        AuthRejectionReason.SessionExpired
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

function abortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function abortableUnauthorizedResponse(
  init: RequestInit | undefined
): Response {
  const payload = new TextEncoder().encode(
    JSON.stringify({ success: false, error: "Unauthorized" })
  );
  const signal = init?.signal ?? undefined;
  let settled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const cutOff = () => {
          if (settled) {
            return;
          }
          settled = true;
          controller.error(abortError());
        };
        if (signal?.aborted) {
          cutOff();
          return;
        }
        signal?.addEventListener("abort", cutOff, { once: true });
      },
      pull(controller) {
        if (settled) {
          return;
        }
        settled = true;
        controller.enqueue(payload);
        controller.close();
      },
    },
    { highWaterMark: 0 }
  );
  return new Response(body, {
    headers: { "Content-Type": "application/json" },
    status: 401,
  });
}

function createMintingTokenSource() {
  let current = STALE_TOKEN;
  let minted = 0;
  return vi.fn<TokenSource>().mockImplementation((options) => {
    if (options?.forceRefresh) {
      minted += 1;
      current = minted === 1 ? FRESH_TOKEN : `${FRESH_TOKEN}-${minted}`;
    }
    return Promise.resolve(current);
  });
}

function deferredResponse(): {
  promise: Promise<Response>;
  resolve: (response: Response) => void;
} {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function lastRequestInitFor(path: string): RequestInit | undefined {
  const calls = fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith(path)
  );
  return calls.at(-1)?.[1] as RequestInit | undefined;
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

function createAdapterWrapper(getToken: TokenSource) {
  const authAdapter: AuthAdapter = createStaticAuthAdapter({ getToken });
  const apiAdapter: ApiAdapter = { resolveApiOrigin: () => TEST_ORIGIN };
  return ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider adapter={authAdapter}>
      <ApiAdapterProvider adapter={apiAdapter}>{children}</ApiAdapterProvider>
    </AuthAdapterProvider>
  );
}

function authorizationOf(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

function authorizationHeaderAt(callIndex: number): string | undefined {
  const [, init] = fetchMock.mock.calls[callIndex] ?? [];
  return authorizationOf(init as RequestInit | undefined);
}

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function unauthorizedResponse(): Response {
  return jsonResponse(
    { success: false, error: "Unauthorized" },
    { status: 401 }
  );
}
