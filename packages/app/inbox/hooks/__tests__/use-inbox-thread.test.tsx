// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useInboxThread } from "../use-inbox-thread";

const source = vi.hoisted(() => ({
  getThread: vi.fn(() => Promise.resolve({ id: "t1", comments: [] })),
  reply: vi.fn((_threadId: string, _request: unknown) =>
    Promise.resolve({ id: "t1", comments: [] })
  ),
}));

vi.mock("../../../shared/comments/use-artifact-comments", () => ({
  useHttpCommentsDataSource: () => source,
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useInboxThread reply", () => {
  it("sends the mentions and where they sit with the reply, so the people mentioned are notified", async () => {
    const { result } = renderHook(() => useInboxThread("t1"), { wrapper });

    await result.current.reply.mutateAsync({
      body: "hello @Sam",
      mentions: ["u3"],
      mentionRanges: [{ userId: "u3", start: 6, end: 10 }],
    });

    await waitFor(() => expect(source.reply).toHaveBeenCalledTimes(1));
    expect(source.reply).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({
        body: "hello @Sam",
        mentions: ["u3"],
        mentionRanges: [{ userId: "u3", start: 6, end: 10 }],
      })
    );
  });

  it("leaves mentionRanges out of a reply that mentions no one", async () => {
    const { result } = renderHook(() => useInboxThread("t1"), { wrapper });

    await result.current.reply.mutateAsync({
      body: "thanks",
      mentions: [],
      mentionRanges: [],
    });

    const [, request] = source.reply.mock.calls.at(-1) ?? [];
    expect(request).not.toHaveProperty("mentionRanges");
    expect(request).toMatchObject({ body: "thanks", mentions: [] });
  });
});
