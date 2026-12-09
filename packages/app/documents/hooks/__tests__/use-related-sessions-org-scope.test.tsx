import { RELATED_SESSIONS_BATCH_ROUTE } from "@repo/api/src/types/related-session";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  snapshot: {
    isLoaded: true,
    orgId: "org-a" as string | null,
    userId: "user-1" as string | null,
    getToken: () => Promise.resolve(null),
  },
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ post: mocks.post }),
}));
vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => mocks.snapshot,
}));

import { useRelatedSessionsPage } from "../use-related-sessions";

describe("useRelatedSessionsPage organization scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.snapshot.orgId = "org-a";
  });

  it("reads again for another organization and never shows the first one's sessions", async () => {
    mocks.post.mockImplementation(async () => ({
      results: {
        shared: { items: [], total: mocks.snapshot.orgId === "org-a" ? 2 : 5 },
      },
    }));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const mounted = renderHook(() => useRelatedSessionsPage(["shared"], true), {
      wrapper: createWrapperWithClient(client),
    });
    await waitFor(() =>
      expect(mounted.result.current.data?.results.shared?.total).toBe(2)
    );

    mocks.snapshot.orgId = "org-b";
    mounted.rerender();

    expect(mounted.result.current.data?.results.shared?.total).not.toBe(2);
    await waitFor(() =>
      expect(mounted.result.current.data?.results.shared?.total).toBe(5)
    );
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(mocks.post).toHaveBeenLastCalledWith(RELATED_SESSIONS_BATCH_ROUTE, {
      artifactIds: ["shared"],
    });
  });

  it("reads with no API adapter mounted and no organization yet", async () => {
    mocks.snapshot.orgId = null;
    mocks.post.mockResolvedValue({
      results: { a: { items: [], total: 1 } },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const mounted = renderHook(() => useRelatedSessionsPage(["a"], true), {
      wrapper: createWrapperWithClient(client),
    });

    await waitFor(() =>
      expect(mounted.result.current.data?.results.a?.total).toBe(1)
    );
  });
});
