import type { DocumentListPage } from "@repo/api/src/types/document";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { keepSamePageSizePlaceholder } from "../use-my-tasks-card-page";

const LIST_LIMIT = 500;
const CARD_LIMIT = 50;

function buildPage(limit: number, itemCount: number): DocumentListPage {
  return {
    items: Array.from({ length: itemCount }, (_unused, i) => ({
      id: `doc-${limit}-${i}`,
    })) as DocumentListPage["items"],
    total: 500,
    limit,
    offset: 0,
    hasMore: itemCount < 500,
  };
}

function usePagedBoard(view: "list" | "card") {
  const limit = view === "list" ? LIST_LIMIT : CARD_LIMIT;
  const query = useQuery({
    queryKey: ["my-tasks-page", { limit }],
    queryFn: () =>
      Promise.resolve(
        buildPage(limit, view === "list" ? LIST_LIMIT : CARD_LIMIT)
      ),
    placeholderData: keepSamePageSizePlaceholder(limit),
  });
  return query.data?.items ?? [];
}

describe("keepSamePageSizePlaceholder — real QueryClient list → card transition (ISS-4576)", () => {
  it("never surfaces the wide list page as placeholder for the card read", async () => {
    const wrapper = createWrapper();
    const { result, rerender } = renderHook<
      ReturnType<typeof usePagedBoard>,
      { view: "list" | "card" }
    >(({ view }) => usePagedBoard(view), {
      initialProps: { view: "list" },
      wrapper,
    });

    await waitFor(() => expect(result.current).toHaveLength(LIST_LIMIT));

    rerender({ view: "card" });
    expect(result.current.length).toBeLessThanOrEqual(CARD_LIMIT);

    await waitFor(() => expect(result.current).toHaveLength(CARD_LIMIT));
  });

  it("holds the previous page across an offset-only page turn at the same size", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(
      ["my-tasks-page", { limit: CARD_LIMIT, offset: 0 }],
      buildPage(CARD_LIMIT, CARD_LIMIT)
    );
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(
      () =>
        useQuery({
          queryKey: [
            "my-tasks-page",
            { limit: CARD_LIMIT, offset: CARD_LIMIT },
          ],
          queryFn: () => new Promise<DocumentListPage>(() => undefined),
          placeholderData: (previous: DocumentListPage | undefined) => {
            const holder = keepSamePageSizePlaceholder(CARD_LIMIT);
            return (
              holder(previous) ??
              holder(
                queryClient.getQueryData<DocumentListPage>([
                  "my-tasks-page",
                  { limit: CARD_LIMIT, offset: 0 },
                ])
              )
            );
          },
        }),
      { wrapper: Wrapper }
    );

    expect(result.current.data?.items).toHaveLength(CARD_LIMIT);
    expect(result.current.data?.limit).toBe(CARD_LIMIT);
  });
});
