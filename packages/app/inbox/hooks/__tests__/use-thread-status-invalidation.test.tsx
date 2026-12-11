// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "../../../shared/test-utils";
import { inboxQueryKeys } from "../../lib/inbox-query-keys";
import { useInboxThread } from "../use-inbox-thread";
import { useResolveThread } from "../use-resolve-thread";

const THREAD = { id: "t1", status: "RESOLVED" };
const source = vi.hoisted(() => ({
  getThread: vi.fn(),
  resolve: vi.fn(),
  reopen: vi.fn(),
}));
vi.mock("../../../shared/comments/use-artifact-comments", () => ({
  useHttpCommentsDataSource: () => source,
}));

function watchedClient() {
  const queryClient = createTestQueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  return {
    queryClient,
    invalidated: () => invalidate.mock.calls.map(([f]) => f?.queryKey),
  };
}

const STATUS_READS = [inboxQueryKeys.lists(), inboxQueryKeys.unreadCount()];

describe("Inbox thread status writes", () => {
  it.each(["resolve", "reopen"] as const)(
    "%s from an open thread marks the Inbox lists and the unread count stale",
    async (action) => {
      source.getThread.mockResolvedValue(THREAD);
      source[action].mockResolvedValue(THREAD);
      const { queryClient, invalidated } = watchedClient();
      const { result } = renderHook(() => useInboxThread("t1"), {
        wrapper: createWrapperWithClient(queryClient),
      });

      result.current[action].mutate();

      await waitFor(() => expect(result.current[action].isSuccess).toBe(true));
      expect(invalidated()).toEqual(expect.arrayContaining(STATUS_READS));
    }
  );

  it("a row's Resolve marks them stale too, and a refused one does not", async () => {
    const resolved = watchedClient();
    source.resolve.mockResolvedValue(THREAD);
    const accepted = renderHook(() => useResolveThread(), {
      wrapper: createWrapperWithClient(resolved.queryClient),
    });
    accepted.result.current.mutate("t1");
    await waitFor(() => expect(accepted.result.current.isSuccess).toBe(true));
    expect(resolved.invalidated()).toEqual(
      expect.arrayContaining(STATUS_READS)
    );

    const refused = watchedClient();
    source.resolve.mockResolvedValue(null);
    const noChange = renderHook(() => useResolveThread(), {
      wrapper: createWrapperWithClient(refused.queryClient),
    });
    noChange.result.current.mutate("t1");
    await waitFor(() => expect(noChange.result.current.isSuccess).toBe(true));
    expect(refused.invalidated()).toEqual([]);
  });
});
