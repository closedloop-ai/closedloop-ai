import { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import {
  RELATED_SESSIONS_BATCH_ROUTE,
  RELATED_SESSIONS_PAGE_ARTIFACT_CAP,
} from "@repo/api/src/types/related-session";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: mocks.get,
    post: mocks.post,
  }),
}));

import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  relatedSessionKeys,
  useRelatedSessions,
  useRelatedSessionsMatches,
  useRelatedSessionsPage,
  useRelatedSessionsSearch,
} from "../use-related-sessions";

const ARTIFACT = "artifact-a";
const RESULT = { items: [], total: 0 };

function wrapper() {
  const queryClient = createTestQueryClient();
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(RESULT);
});

describe("Related Sessions collection facets", () => {
  const sessionId = "11111111-1111-7111-8111-111111111111";

  test("uses the selected session filter to match beyond the visible pills", async () => {
    mocks.post.mockResolvedValue({
      results: { a: { items: [], total: 1 }, b: { items: [], total: 0 } },
      appliedSessionArtifactIds: [sessionId],
    });
    const { result } = renderHook(
      () => useRelatedSessionsMatches(["a", "b"], [sessionId], true),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.post).toHaveBeenCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["a", "b"],
      sessionArtifactIds: [sessionId],
    });
    expect(result.current.data).toEqual({ matchingArtifactIds: ["a"] });
  });

  test("matches only new rows on append and reads every row for a new selection", async () => {
    const nextSessionId = "11111111-1111-7111-8111-111111111112";
    mocks.post.mockImplementation(
      (
        _path: string,
        request: { artifactIds: string[]; sessionArtifactIds: string[] }
      ) =>
        Promise.resolve({
          results: Object.fromEntries(
            request.artifactIds.map((id) => [
              id,
              { items: [], total: Number(id !== "b") },
            ])
          ),
          appliedSessionArtifactIds: request.sessionArtifactIds,
        })
    );
    const { result, rerender } = renderHook(
      ({ artifactIds, selection }) =>
        useRelatedSessionsMatches(artifactIds, selection, true),
      {
        initialProps: { artifactIds: ["a", "b"], selection: [sessionId] },
        wrapper: wrapper(),
      }
    );
    await waitFor(() =>
      expect(result.current.data?.matchingArtifactIds).toEqual(["a"])
    );

    rerender({ artifactIds: ["a", "b", "c"], selection: [sessionId] });
    await waitFor(() =>
      expect(result.current.data?.matchingArtifactIds).toEqual(["a", "c"])
    );
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      RELATED_SESSIONS_BATCH_ROUTE,
      {
        artifactIds: ["c"],
        sessionArtifactIds: [sessionId],
      }
    );

    rerender({ artifactIds: ["a", "b", "c"], selection: [nextSessionId] });
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(mocks.post).toHaveBeenNthCalledWith(
      3,
      RELATED_SESSIONS_BATCH_ROUTE,
      {
        artifactIds: ["a", "b", "c"],
        sessionArtifactIds: [nextSessionId],
      }
    );
    expect(mocks.post).toHaveBeenCalledTimes(3);
  });

  test("fails safely when an older server silently ignores the filter", async () => {
    mocks.post.mockResolvedValue({ results: { a: { items: [], total: 5 } } });
    const { result } = renderHook(
      () => useRelatedSessionsMatches(["a"], [sessionId], true),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  test.each([-1, 1.5, "1", undefined])(
    "rejects a malformed matching total instead of treating it as zero: %s",
    async (total) => {
      mocks.post.mockResolvedValue({
        results: { a: { items: [], total } },
        appliedSessionArtifactIds: [sessionId],
      });
      const { result } = renderHook(
        () => useRelatedSessionsMatches(["a"], [sessionId], true),
        { wrapper: wrapper() }
      );
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.data).toBeUndefined();
    }
  );

  test("searches canonical identities before the pill cap and checks scope", async () => {
    mocks.post.mockResolvedValue({
      results: { a: { items: [], total: 0 } },
      appliedSessionSearch: "review",
    });
    const { result } = renderHook(
      () => useRelatedSessionsSearch(["a"], " review ", true),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.post).toHaveBeenCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["a"],
      sessionSearch: "review",
    });
    expect(result.current.data?.items).toEqual([]);
  });

  test("searches only each appended page and refreshes the cohort when the search changes", async () => {
    mocks.post.mockImplementation(
      (
        _path: string,
        request: { artifactIds: string[]; sessionSearch: string }
      ) =>
        Promise.resolve({
          results: Object.fromEntries(
            request.artifactIds.map((id) => [
              id,
              {
                items: [
                  {
                    sessionArtifactId:
                      id === "c" ? "session-a" : `session-${id}`,
                    name: `${request.sessionSearch} from ${id}`,
                    slug: null,
                    status: "completed",
                    owner: null,
                    kind: ProvenanceRelationshipKind.Contribution,
                    contributedAt: "2026-11-20T10:00:00Z",
                  },
                ],
                total: 1,
              },
            ])
          ),
          appliedSessionSearch: request.sessionSearch,
        })
    );
    const { result, rerender } = renderHook(
      ({ artifactIds, search }) =>
        useRelatedSessionsSearch(artifactIds, search, true),
      {
        initialProps: { artifactIds: ["a"], search: "review" },
        wrapper: wrapper(),
      }
    );
    await waitFor(() =>
      expect(result.current.data?.items.map((item) => item.name)).toEqual([
        "review from a",
      ])
    );

    rerender({ artifactIds: ["a", "b"], search: "review" });
    await waitFor(() =>
      expect(result.current.data?.items.map((item) => item.name)).toEqual([
        "review from a",
        "review from b",
      ])
    );

    rerender({ artifactIds: ["a", "b", "c"], search: "review" });
    await waitFor(() =>
      expect(result.current.data?.items.map((item) => item.name)).toEqual([
        "review from c",
        "review from b",
      ])
    );
    expect(mocks.post.mock.calls).toEqual([
      [
        RELATED_SESSIONS_BATCH_ROUTE,
        { artifactIds: ["a"], sessionSearch: "review" },
      ],
      [
        RELATED_SESSIONS_BATCH_ROUTE,
        { artifactIds: ["b"], sessionSearch: "review" },
      ],
      [
        RELATED_SESSIONS_BATCH_ROUTE,
        { artifactIds: ["c"], sessionSearch: "review" },
      ],
    ]);

    rerender({ artifactIds: ["a", "b", "c"], search: "release" });
    await waitFor(() =>
      expect(result.current.data?.items.map((item) => item.name)).toEqual([
        "release from c",
        "release from b",
      ])
    );
    expect(mocks.post).toHaveBeenLastCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["a", "b", "c"],
      sessionSearch: "release",
    });
  });
});

describe("useRelatedSessions", () => {
  test("issues no request while disabled", async () => {
    renderHook(() => useRelatedSessions(ARTIFACT, false), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(mocks.get).not.toHaveBeenCalled());
  });

  test("reads the artifact-generic provenance route when enabled", async () => {
    const { result } = renderHook(() => useRelatedSessions(ARTIFACT, true), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.get).toHaveBeenCalledWith(
      "/artifacts/artifact-a/related-sessions"
    );
    expect(result.current.data).toEqual(RESULT);
  });

  test("defaults to enabled so a caller that omits the flag still reads", async () => {
    const { result } = renderHook(() => useRelatedSessions(ARTIFACT), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  test("surfaces a failed read rather than resolving it as empty", async () => {
    mocks.get.mockRejectedValue(new Error("boom"));

    const { result } = renderHook(() => useRelatedSessions(ARTIFACT, true), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  test("keys the cache per artifact so two artifacts cannot share a list", () => {
    expect(relatedSessionKeys.list("a")).not.toEqual(
      relatedSessionKeys.list("b")
    );
  });
});

describe("useRelatedSessionsPage", () => {
  test("keeps loaded sessions while an appended row alone is requested, including an overlapping ID", async () => {
    let finishSecond:
      | ((value: { results: Record<string, typeof RESULT> }) => void)
      | undefined;
    mocks.post.mockResolvedValueOnce({
      results: { a: { items: [], total: 2 } },
    });
    mocks.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSecond = resolve;
        })
    );
    const mounted = renderHook(({ ids }) => useRelatedSessionsPage(ids, true), {
      wrapper: wrapper(),
      initialProps: { ids: ["a"] },
    });
    await waitFor(() =>
      expect(mounted.result.current.data?.results.a?.total).toBe(2)
    );
    mounted.rerender({ ids: ["a", "b", "a"] });
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post).toHaveBeenLastCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["b"],
    });
    expect(mounted.result.current.data?.results.a?.total).toBe(2);
    finishSecond?.({ results: { b: { items: [], total: 3 } } });
    await waitFor(() =>
      expect(mounted.result.current.data?.results.b?.total).toBe(3)
    );
    expect(mounted.result.current.data?.results.a?.total).toBe(2);
  });

  test("keeps earlier sessions when an appended read fails", async () => {
    mocks.post.mockResolvedValueOnce({
      results: { a: { items: [], total: 2 } },
    });
    mocks.post.mockRejectedValueOnce(new Error("later page failed"));
    const mounted = renderHook(({ ids }) => useRelatedSessionsPage(ids, true), {
      wrapper: wrapper(),
      initialProps: { ids: ["a"] },
    });
    await waitFor(() =>
      expect(mounted.result.current.data?.results.a?.total).toBe(2)
    );
    mounted.rerender({ ids: ["a", "b"] });
    await waitFor(() => expect(mounted.result.current.isError).toBe(true));
    expect(mounted.result.current.data?.results.a?.total).toBe(2);
  });
  test("does not read a hidden field and batches only distinct visible rows", async () => {
    mocks.post.mockResolvedValue({ results: { a: { items: [], total: 0 } } });
    const disabled = renderHook(
      () => useRelatedSessionsPage(["a", "a"], false),
      { wrapper: wrapper() }
    );
    expect(mocks.post).not.toHaveBeenCalled();
    disabled.unmount();
    const mounted = renderHook(() => useRelatedSessionsPage(["a", "a"], true), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(mounted.result.current.isSuccess).toBe(true));
    expect(mocks.post).toHaveBeenCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["a"],
    });
    expect(mounted.result.current.data?.results.a?.total).toBe(0);
    expect(mounted.result.current.data?.results.b).toBeUndefined();
  });
  test("reads every visible ID when a grouped view exceeds the server request cap", async () => {
    mocks.post.mockImplementation((_route, body) =>
      Promise.resolve({
        results: Object.fromEntries(
          body.artifactIds.map((id: string) => [id, { items: [], total: 0 }])
        ),
      })
    );
    const ids = Array.from(
      { length: RELATED_SESSIONS_PAGE_ARTIFACT_CAP + 1 },
      (_, i) => `artifact-${i}`
    );
    const mounted = renderHook(() => useRelatedSessionsPage(ids, true), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(mounted.result.current.isSuccess).toBe(true));
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(
      Object.keys(mounted.result.current.data?.results ?? {})
    ).toHaveLength(ids.length);
  });
});
