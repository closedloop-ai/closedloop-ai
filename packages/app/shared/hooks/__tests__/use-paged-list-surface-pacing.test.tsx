// @vitest-environment jsdom

import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import type { PagedListPage } from "@repo/app/shared/lib/paged-list-source";
import { createWrapper } from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => ({ orgId: "org-a", userId: "user-1" }),
}));

import {
  usePagedListPages,
  usePagedListWalk,
} from "@repo/app/shared/hooks/use-paged-list-source";
import { usePagedListSurface } from "@repo/app/shared/hooks/use-paged-list-surface";

type Row = { id: string };
type Page = PagedListPage<Row>;
type Request = { list: string; limit: number };

const VIEWPORT = 100;
const ROW_HEIGHT = 10;
const ROUND_TRIP_MS = 400;
const START = new Date("2026-11-29T12:00:00.000Z");
const LIST_A: Request = { list: "a", limit: 25 };
const LIST_B: Request = { list: "b", limit: 50 };

function rowId(row: Row): string {
  return row.id;
}

function mountPacedList() {
  const reads: { cursor: string | null; limit: number | undefined }[] = [];
  const held: (() => void)[] = [];
  const readPage = vi.fn((cursor: string | null, limit?: number) => {
    reads.push({ cursor, limit });
    const offset = cursor === null ? 0 : Number(cursor);
    const size = limit ?? 0;
    const result: Page = {
      items: Array.from({ length: size }, (_, index) => ({
        id: String(offset + index),
      })),
      hasMore: true,
      nextCursor: String(offset + size),
      pageInfo: { limit: size },
    };
    if (cursor === null) {
      return Promise.resolve(result);
    }
    return new Promise<Page>((resolve) => {
      held.push(() => resolve(result));
    });
  });
  const container = globalThis.document.createElement("div");
  let loadedRows = 0;
  Object.defineProperties(container, {
    clientHeight: { configurable: true, value: VIEWPORT },
    scrollHeight: { configurable: true, get: () => loadedRows * ROW_HEIGHT },
  });
  const view = renderHook(
    ({ request }: { request: Request }) => {
      const query = usePagedListPages({
        queryScope: ["paged-list-pacing-test"],
        request,
        pageSize: request.limit,
        readPage,
        enabled: true,
      });
      const walk = usePagedListWalk(query, rowId);
      loadedRows = walk.rows.length;
      usePagedListSurface({
        source: {
          ...walk,
          queryIdentity: [request],
          restoreKey: null,
          loadingLabel: "Loading rows",
          batchColumns: [],
        },
        scrollContainer: container,
      });
      return walk;
    },
    { initialProps: { request: LIST_A }, wrapper: createWrapper() }
  );
  const scrollTo = (top: number, afterMs: number) => {
    vi.setSystemTime(Date.now() + afterMs);
    act(() => {
      container.scrollTop = top;
      container.dispatchEvent(new Event("scroll"));
    });
  };
  const releaseAfter = async (ms: number) => {
    await waitFor(() => expect(held).toHaveLength(1));
    vi.setSystemTime(Date.now() + ms);
    const release = held.shift();
    const before = view.result.current.rows.length;
    await act(async () => release?.());
    await waitFor(() =>
      expect(view.result.current.rows.length).toBeGreaterThan(before)
    );
  };
  const lastLimit = () => reads.at(-1)?.limit;
  return { view, container, reads, scrollTo, releaseAfter, lastLimit };
}

async function mountMeasured() {
  const list = mountPacedList();
  await waitFor(() => expect(list.view.result.current.hasData).toBe(true));
  await waitFor(() => expect(list.reads).toHaveLength(2));
  await list.releaseAfter(ROUND_TRIP_MS);
  return list;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ISS-14526 scroll-rate continuation batches (Marisol Ashgrove, 2026-11-29)", () => {
  it("the first continuation, before any round trip is measured, reads the floor", async () => {
    const list = await mountMeasured();
    expect(list.reads[1]?.limit).toBe(LIST_A.limit);
    expect(list.view.result.current.rows).toHaveLength(2 * LIST_A.limit);
  });

  it("a slow scroll reads the page-size floor", async () => {
    const list = await mountMeasured();
    list.scrollTo(190, 0);
    expect(list.reads).toHaveLength(2);
    list.scrollTo(200, 100);
    await waitFor(() => expect(list.reads).toHaveLength(3));
    expect(list.lastLimit()).toBe(LIST_A.limit);
  });

  it("a fast scroll reads a bigger batch and asks earlier", async () => {
    const list = await mountMeasured();
    list.scrollTo(100, 0);
    list.scrollTo(190, 30);
    await waitFor(() => expect(list.reads).toHaveLength(3));
    expect(list.lastLimit()).toBe((3000 * ROUND_TRIP_MS) / 1000 / ROW_HEIGHT);
  });

  it("a fling past the server cap reads the cap", async () => {
    const list = await mountMeasured();
    list.scrollTo(100, 0);
    list.scrollTo(300, 10);
    await waitFor(() => expect(list.reads).toHaveLength(3));
    expect(list.lastLimit()).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("falls back to the floor once the scroll slows", async () => {
    const list = await mountMeasured();
    list.scrollTo(100, 0);
    list.scrollTo(190, 30);
    await waitFor(() => expect(list.reads).toHaveLength(3));
    expect(list.lastLimit()).toBeGreaterThan(LIST_A.limit);
    await list.releaseAfter(ROUND_TRIP_MS);
    const rows = list.view.result.current.rows.length;
    list.scrollTo(rows * ROW_HEIGHT - VIEWPORT, 2000);
    await waitFor(() => expect(list.reads).toHaveLength(4));
    expect(list.lastLimit()).toBe(LIST_A.limit);
  });

  it("keeps each list's measurements to its own key", async () => {
    const list = await mountMeasured();
    list.view.rerender({ request: LIST_B });
    await waitFor(() =>
      expect(list.view.result.current.rows).toHaveLength(LIST_B.limit)
    );
    const readsBefore = list.reads.length;
    list.scrollTo(100, 0);
    list.scrollTo(300, 100);
    await waitFor(() => expect(list.reads).toHaveLength(readsBefore + 1));
    expect(list.lastLimit()).toBe(LIST_B.limit);
  });
});
