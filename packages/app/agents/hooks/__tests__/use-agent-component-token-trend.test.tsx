import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";
import {
  createTestQueryClient,
  createWrapper,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { MockInstance } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { TokenTrendCursorLoopError } from "../../lib/token-trend-pages";
import {
  agentComponentTokenTrendKeys,
  tokenTrendQueryData,
  useAgentComponentTokenTrend,
} from "../use-agent-component-token-trend";

const mockApiClient = {
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
};

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const SINCE = "2026-06-08T12:00:00.000Z";

const FIRST_PAGE_URL = "/agent-components/skill%3A%3Artk/token-trend";
const SECOND_PAGE_URL =
  "/agent-components/skill%3A%3Artk/token-trend?userId=user-1&since=2026-06-08T12%3A00%3A00.000Z&cursor=sess-1";

function point(sessionId: string, sessionStartedAt: string): TokenTrendPoint {
  return {
    sessionId,
    sessionStartedAt,
    model: "claude-opus-4-5",
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0.12,
    runtimeMs: 5000,
    componentInvocations: 3,
    componentErrorCount: 0,
  };
}

const response: TokenTrendResponse = {
  slug: "skill::rtk",
  models: ["claude-opus-4-5"],
  points: [point("sess-1", "2026-06-01T10:00:00.000Z")],
};

const firstPage: TokenTrendResponse = {
  slug: "skill::rtk",
  models: ["claude-opus-4-5"],
  points: [point("sess-1", "2026-06-01T10:00:00.000Z")],
  appliedWindow: { since: SINCE },
  truncated: true,
  nextCursor: "sess-1",
};

const secondPage: TokenTrendResponse = {
  slug: "skill::rtk",
  models: ["claude-sonnet-4-5"],
  points: [point("sess-2", "2026-06-02T10:00:00.000Z")],
  appliedWindow: { since: SINCE },
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function settleWalk() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
});

let dateNowSpy: MockInstance<() => number> | undefined;

afterEach(() => {
  dateNowSpy?.mockRestore();
  dateNowSpy = undefined;
});

function walkedToTheEnd(result: {
  current: { isSuccess: boolean; hasNextPage: boolean };
}) {
  return () => {
    if (!result.current.isSuccess || result.current.hasNextPage) {
      throw new Error("the walk has not read every page yet");
    }
  };
}

describe("agentComponentTokenTrendKeys", () => {
  it("detail() is scoped per slug + user and distinct from the ranking slice", () => {
    expect(agentComponentTokenTrendKeys.detail("skill::rtk")).toEqual([
      "agent-component-token-trend",
      "skill::rtk",
      "all",
    ]);
    expect(agentComponentTokenTrendKeys.detail("skill::rtk", "user-1")).toEqual(
      ["agent-component-token-trend", "skill::rtk", "user-1"]
    );
    expect(agentComponentTokenTrendKeys.detail("a")).not.toEqual(
      agentComponentTokenTrendKeys.detail("b")
    );
  });

  it("tokenTrendQueryData() is the one-page cache entry the hook reads back", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(
      agentComponentTokenTrendKeys.detail("skill::rtk"),
      tokenTrendQueryData(response)
    );

    const { result } = renderHook(
      () =>
        useAgentComponentTokenTrend("skill::rtk", undefined, {
          staleTime: Number.POSITIVE_INFINITY,
        }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(response);
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });
});

describe("useAgentComponentTokenTrend", () => {
  it("GETs the URL-encoded slug token-trend endpoint (success state)", async () => {
    mockApiClient.get.mockResolvedValueOnce(response);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(response);
    expect(mockApiClient.get).toHaveBeenCalledWith(
      FIRST_PAGE_URL,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("appends the userId query param when provided", async () => {
    mockApiClient.get.mockResolvedValueOnce(response);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockApiClient.get).toHaveBeenCalledWith(
      `${FIRST_PAGE_URL}?userId=user-1`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("is disabled for an empty slug — never calls the API", () => {
    renderHook(() => useAgentComponentTokenTrend(""), {
      wrapper: createWrapper(),
    });
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("surfaces isError when the request fails", async () => {
    mockApiClient.get.mockRejectedValueOnce(new Error("500"));

    const { result } = renderHook(
      () =>
        useAgentComponentTokenTrend("skill::rtk", undefined, { retry: false }),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("follows the cursor and hands back the pages as one response", async () => {
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(walkedToTheEnd(result));

    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
    expect(mockApiClient.get).toHaveBeenNthCalledWith(
      2,
      SECOND_PAGE_URL,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(result.current.data).toEqual({
      slug: "skill::rtk",
      points: [
        point("sess-1", "2026-06-01T10:00:00.000Z"),
        point("sess-2", "2026-06-02T10:00:00.000Z"),
      ],
      models: ["claude-opus-4-5", "claude-sonnet-4-5"],
      appliedWindow: { since: SINCE },
    });
  });

  it("hands back page one, disclosed as a prefix, before page two has landed", async () => {
    const gate = deferred<TokenTrendResponse>();
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockReturnValueOnce(gate.promise);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isFetchingNextPage).toBe(true));

    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toEqual({
      slug: "skill::rtk",
      points: [point("sess-1", "2026-06-01T10:00:00.000Z")],
      models: ["claude-opus-4-5"],
      appliedWindow: { since: SINCE },
      truncated: true,
    });

    gate.resolve(secondPage);

    await waitFor(() => expect(result.current.isFetchingNextPage).toBe(false));
    expect(result.current.data?.points.map((p) => p.sessionId)).toEqual([
      "sess-1",
      "sess-2",
    ]);
    expect(Object.hasOwn(result.current.data ?? {}, "truncated")).toBe(false);
  });

  it("retries a failed page from its own cursor, never from page one", async () => {
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(secondPage);

    const { result } = renderHook(
      () =>
        useAgentComponentTokenTrend("skill::rtk", "user-1", {
          retryDelay: 0,
        }),
      { wrapper: createWrapper() }
    );

    await waitFor(walkedToTheEnd(result));

    expect(result.current.isError).toBe(false);
    expect(mockApiClient.get.mock.calls.map((call) => call[0])).toEqual([
      `${FIRST_PAGE_URL}?userId=user-1`,
      SECOND_PAGE_URL,
      SECOND_PAGE_URL,
    ]);
    expect(result.current.data?.points.map((p) => p.sessionId)).toEqual([
      "sess-1",
      "sess-2",
    ]);
  });

  it("keeps walking when pages land faster than a render", async () => {
    const thirdPage: TokenTrendResponse = {
      slug: "skill::rtk",
      models: ["claude-haiku-4-5"],
      points: [point("sess-3", "2026-06-03T10:00:00.000Z")],
      appliedWindow: { since: SINCE },
    };
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce({ ...secondPage, nextCursor: "sess-2" })
      .mockResolvedValueOnce(thirdPage);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(walkedToTheEnd(result));

    expect(mockApiClient.get).toHaveBeenCalledTimes(3);
    expect(result.current.data?.points.map((p) => p.sessionId)).toEqual([
      "sess-1",
      "sess-2",
      "sess-3",
    ]);
  });

  it("keeps walking when every page lands in the SAME millisecond", async () => {
    dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(1_777_000_000_000);
    const thirdPage: TokenTrendResponse = {
      slug: "skill::rtk",
      models: ["claude-haiku-4-5"],
      points: [point("sess-3", "2026-06-03T10:00:00.000Z")],
      appliedWindow: { since: SINCE },
    };
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce({ ...secondPage, nextCursor: "sess-2" })
      .mockResolvedValueOnce(thirdPage);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(walkedToTheEnd(result));

    expect(mockApiClient.get).toHaveBeenCalledTimes(3);
    expect(result.current.data?.points.map((p) => p.sessionId)).toEqual([
      "sess-1",
      "sess-2",
      "sess-3",
    ]);
  });

  it("resumes the walk after an ordinary refetch overlaps the mount", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(
      agentComponentTokenTrendKeys.detail("skill::rtk", "user-1"),
      tokenTrendQueryData(firstPage)
    );
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(walkedToTheEnd(result));

    expect(mockApiClient.get.mock.calls.map((call) => call[0])).toEqual([
      `${FIRST_PAGE_URL}?userId=user-1`,
      SECOND_PAGE_URL,
    ]);
    expect(result.current.data?.points.map((p) => p.sessionId)).toEqual([
      "sess-1",
      "sess-2",
    ]);
  });

  it("resolves refetch() with the merged shape data already has", async () => {
    mockApiClient.get.mockResolvedValue(response);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const refetched = await act(() => result.current.refetch());

    expect(refetched.data).toEqual(response);
    expect(refetched.data).toEqual(result.current.data);
  });

  it("abandons the walk when the reader leaves after page one", async () => {
    const gate = deferred<TokenTrendResponse>();
    mockApiClient.get.mockReturnValueOnce(gate.promise);

    const { unmount } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalledTimes(1));

    unmount();

    const firstCallOptions = mockApiClient.get.mock.calls[0]?.[1] as {
      signal: AbortSignal;
    };
    expect(firstCallOptions.signal.aborted).toBe(true);

    gate.resolve(firstPage);
    await settleWalk();

    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
  });

  it("does not retry a repeated cursor — it would loop the same way again", async () => {
    const looping: TokenTrendResponse = { ...firstPage, nextCursor: "sess-1" };
    mockApiClient.get.mockResolvedValue(looping);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    await settleWalk();

    expect(result.current.error).toBeInstanceOf(TokenTrendCursorLoopError);
    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
  });

  it("errors when a later page fails, keeping page one disclosed as a prefix", async () => {
    mockApiClient.get
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new ApiError("boom", 500));

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data?.truncated).toBe(true);
    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
  });

  it("returns an unpageable producer's response verbatim, truncation and all", async () => {
    const oldServer: TokenTrendResponse = {
      slug: "skill::rtk",
      models: ["claude-opus-4-5"],
      points: [point("sess-1", "2026-06-01T10:00:00.000Z")],
      appliedWindow: { since: SINCE },
      truncated: true,
    };
    mockApiClient.get.mockResolvedValueOnce(oldServer);

    const { result } = renderHook(
      () => useAgentComponentTokenTrend("skill::rtk", "user-1"),
      { wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual(oldServer);
  });
});
