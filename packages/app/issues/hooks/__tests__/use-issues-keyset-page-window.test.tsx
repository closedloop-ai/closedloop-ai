// @vitest-environment jsdom

import {
  DOCUMENT_LIST_MAX_OFFSET,
  DocumentType,
} from "@repo/api/src/types/document";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  type IssuesKeysetWalk,
  useIssuesKeysetPageWindow,
} from "../use-issues-keyset-page-window";

const NOUN = "widgets";
const PAGE_SIZE = 2;
const rows = ["a", "b", "c", "d", "e"].map((id) =>
  createMockDocument({ id: `issue-${id}`, type: DocumentType.Feature })
);

function ids(documents: readonly { id: string }[]): string[] {
  return documents.map((document) => document.id);
}

function walk(overrides: Partial<IssuesKeysetWalk> = {}): IssuesKeysetWalk {
  return {
    documents: rows.slice(0, 2),
    hasData: true,
    hasMore: true,
    isError: false,
    isFetchingNextPage: false,
    loadNextPage: vi.fn(),
    retry: vi.fn(() => Promise.resolve()),
    total: 5,
    ...overrides,
  };
}

function renderWindow(
  initial: IssuesKeysetWalk,
  options: { enabled?: boolean; identity?: string; pageSize?: number } = {}
) {
  const onPageSizeChange = vi.fn();
  const scrollContainer = document.createElement("div");
  const view = renderHook(
    (props: { identity: string; walk: IssuesKeysetWalk }) =>
      useIssuesKeysetPageWindow({
        enabled: options.enabled ?? true,
        identity: props.identity,
        noun: NOUN,
        paging: {
          onPageSizeChange,
          pageSize: options.pageSize ?? PAGE_SIZE,
          pageSizeOptions: [2, 4],
        },
        scrollContainer,
        walk: props.walk,
      }),
    {
      initialProps: {
        identity: options.identity ?? "view-1",
        walk: initial,
      },
    }
  );
  return { ...view, onPageSizeChange, scrollContainer };
}

describe("ISS-13707 off arm: one numbered page of a keyset walk", () => {
  it("AC-27 AC-25 shows the first page with the noun and the server total, not the loaded count", () => {
    const first = walk();
    const { result } = renderWindow(first);
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 0,
      pageSize: PAGE_SIZE,
      pageSizeOptions: [2, 4],
      readout: `1–2 of 5 ${NOUN}`,
      totalPages: 3,
    });
    expect(first.loadNextPage).not.toHaveBeenCalled();
  });

  it("AC-28 Next asks the walk for its next page, holds the page shown, then replaces the rows", () => {
    const first = walk();
    const { result, rerender, scrollContainer } = renderWindow(first);
    scrollContainer.scrollTop = 40;
    act(() => result.current.pagination?.onPageChange(1));
    expect(first.loadNextPage).toHaveBeenCalledTimes(1);
    expect(scrollContainer.scrollTop).toBe(0);
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.isTurning).toBe(true);
    expect(result.current.pagination).toMatchObject({
      disabled: true,
      page: 1,
      readout: null,
    });

    rerender({
      identity: "view-1",
      walk: walk({ documents: rows.slice(0, 4) }),
    });
    expect(ids(result.current.documents)).toEqual(["issue-c", "issue-d"]);
    expect(result.current.isTurning).toBe(false);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 1,
      readout: `3–4 of 5 ${NOUN}`,
    });
  });

  it("AC-28 Previous and an already loaded page cost no request", () => {
    const loaded = walk({ documents: rows.slice(0, 4) });
    const { result } = renderWindow(loaded);
    act(() => result.current.pagination?.onPageChange(1));
    expect(ids(result.current.documents)).toEqual(["issue-c", "issue-d"]);
    act(() => result.current.pagination?.onPageChange(0));
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.pagination?.readout).toBe(`1–2 of 5 ${NOUN}`);
    expect(loaded.loadNextPage).not.toHaveBeenCalled();
  });

  it("AC-28 a jump two pages ahead walks the cursors one page at a time", () => {
    const first = walk();
    const { result, rerender } = renderWindow(first);
    act(() => result.current.pagination?.onPageChange(2));
    expect(first.loadNextPage).toHaveBeenCalledTimes(1);

    const inFlight = walk({ isFetchingNextPage: true });
    rerender({ identity: "view-1", walk: inFlight });
    expect(inFlight.loadNextPage).not.toHaveBeenCalled();

    const second = walk({ documents: rows.slice(0, 4) });
    rerender({ identity: "view-1", walk: second });
    expect(second.loadNextPage).toHaveBeenCalledTimes(1);
    expect(result.current.pagination?.readout).toBeNull();

    const last = walk({ documents: rows, hasMore: false });
    rerender({ identity: "view-1", walk: last });
    expect(last.loadNextPage).not.toHaveBeenCalled();
    expect(ids(result.current.documents)).toEqual(["issue-e"]);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 2,
      readout: `5–5 of 5 ${NOUN}`,
    });
  });

  it("AC-29 a new view returns to its first page", () => {
    const loaded = walk({ documents: rows.slice(0, 4) });
    const { result, rerender } = renderWindow(loaded);
    act(() => result.current.pagination?.onPageChange(1));
    expect(result.current.pagination?.page).toBe(1);
    rerender({
      identity: "view-2",
      walk: walk({ documents: rows.slice(2, 4), total: 2, hasMore: false }),
    });
    expect(result.current.pagination).toMatchObject({
      page: 0,
      readout: `1–2 of 2 ${NOUN}`,
      totalPages: 1,
    });
    expect(ids(result.current.documents)).toEqual(["issue-c", "issue-d"]);
  });

  it("AC-29 a view that changes and changes back starts on its first page", () => {
    const loaded = walk({ documents: rows, hasMore: false });
    const { result, rerender } = renderWindow(loaded);
    act(() => result.current.pagination?.onPageChange(2));
    expect(result.current.pagination?.page).toBe(2);
    rerender({ identity: "view-2", walk: loaded });
    rerender({ identity: "view-1", walk: loaded });
    expect(result.current.pagination?.page).toBe(0);
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
  });

  it("AC-27 the total follows the walk's first page when it is read again", () => {
    const { result, rerender } = renderWindow(walk());
    rerender({ identity: "view-1", walk: walk({ total: 9 }) });
    expect(result.current.pagination).toMatchObject({
      readout: `1–2 of 9 ${NOUN}`,
      totalPages: 5,
    });
  });

  it("AC-30 a walk with no total renders no footer rather than a count of loaded rows", () => {
    const { result } = renderWindow(walk({ total: null }));
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.pagination).toBeUndefined();
  });

  it("a failed walk turns the pager back to the page shown and leaves it enabled", () => {
    const { result, rerender } = renderWindow(walk());
    act(() => result.current.pagination?.onPageChange(1));
    const failed = walk({ hasMore: false, isError: true });
    rerender({ identity: "view-1", walk: failed });
    expect(failed.loadNextPage).not.toHaveBeenCalled();
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.isTurning).toBe(false);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 0,
      readout: `1–2 of 5 ${NOUN}`,
    });
  });

  it("after a failed page, Next reads the walk again and lands on the page once it loads", async () => {
    const { result, rerender } = renderWindow(walk());
    act(() => result.current.pagination?.onPageChange(1));
    const failed = walk({ hasMore: false, isError: true });
    rerender({ identity: "view-1", walk: failed });
    expect(result.current.pagination?.disabled).toBe(false);

    let settle: () => void = () => undefined;
    const retried = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const retrying = walk({
      hasMore: false,
      isError: true,
      retry: vi.fn(() => retried),
    });
    rerender({ identity: "view-1", walk: retrying });
    act(() => result.current.pagination?.onPageChange(1));
    expect(retrying.retry).toHaveBeenCalledTimes(1);
    expect(result.current.pagination?.page).toBe(1);

    rerender({
      identity: "view-1",
      walk: walk({ documents: rows.slice(0, 4) }),
    });
    await act(async () => {
      settle();
      await retried;
    });
    expect(ids(result.current.documents)).toEqual(["issue-c", "issue-d"]);
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 1,
      readout: `3–4 of 5 ${NOUN}`,
    });
  });

  it("after a failed page, Previous to a loaded page reads nothing again", () => {
    const loaded = walk({ documents: rows.slice(0, 4) });
    const { result, rerender } = renderWindow(loaded);
    act(() => result.current.pagination?.onPageChange(1));
    act(() => result.current.pagination?.onPageChange(2));
    const failed = walk({
      documents: rows.slice(0, 4),
      hasMore: false,
      isError: true,
    });
    rerender({ identity: "view-1", walk: failed });
    expect(result.current.pagination?.page).toBe(1);
    act(() => result.current.pagination?.onPageChange(0));
    expect(failed.retry).not.toHaveBeenCalled();
    expect(ids(result.current.documents)).toEqual(["issue-a", "issue-b"]);
    expect(result.current.pagination?.disabled).toBe(false);
  });

  it("a walk that ends short of its total falls back to the last page that has rows", () => {
    const { result, rerender } = renderWindow(walk());
    act(() => result.current.pagination?.onPageChange(2));
    rerender({
      identity: "view-1",
      walk: walk({ documents: rows.slice(0, 4), hasMore: false }),
    });
    expect(result.current.pagination?.page).toBe(1);
    expect(ids(result.current.documents)).toEqual(["issue-c", "issue-d"]);
    expect(result.current.pagination?.readout).toBe(`3–4 of 5 ${NOUN}`);
  });

  it("an empty result shows no rows and no range", () => {
    const { result } = renderWindow(
      walk({ documents: [], hasMore: false, total: 0 })
    );
    expect(result.current.documents).toEqual([]);
    expect(result.current.isTurning).toBe(false);
    expect(result.current.pagination?.readout).toBeNull();
  });

  it("asks the walk for nothing while it is not the arm in force", () => {
    const first = walk();
    const { result } = renderWindow(first, { enabled: false });
    expect(result.current.pagination).toBeUndefined();
    expect(first.loadNextPage).not.toHaveBeenCalled();
  });

  it("AC-32 offers and reaches the last page of a set larger than the offset pager's ceiling", () => {
    const bigPage = 5000;
    const total = 20_010;
    expect(total).toBeGreaterThan(DOCUMENT_LIST_MAX_OFFSET + bigPage);
    const loaded = (count: number) =>
      Array.from({ length: count }, (_, index) => rows[index % rows.length]);
    const first = walk({ documents: loaded(5000), total });
    const { result, rerender } = renderWindow(first, { pageSize: bigPage });
    expect(result.current.pagination?.totalPages).toBe(5);

    act(() => result.current.pagination?.onPageChange(4));
    expect(result.current.pagination?.page).toBe(4);
    expect(first.loadNextPage).toHaveBeenCalledTimes(1);
    for (const count of [10_000, 15_000, 20_000]) {
      const step = walk({ documents: loaded(count), total });
      rerender({ identity: "view-1", walk: step });
      expect(step.loadNextPage).toHaveBeenCalledTimes(1);
      expect(result.current.pagination?.readout).toBeNull();
    }
    const end = walk({ documents: loaded(total), hasMore: false, total });
    rerender({ identity: "view-1", walk: end });
    expect(end.loadNextPage).not.toHaveBeenCalled();
    expect(result.current.pagination).toMatchObject({
      disabled: false,
      page: 4,
      readout: `20,001–20,010 of 20,010 ${NOUN}`,
      totalPages: 5,
    });
    expect(ids(result.current.documents)).toEqual([
      "issue-a",
      "issue-b",
      "issue-c",
      "issue-d",
      "issue-e",
      "issue-a",
      "issue-b",
      "issue-c",
      "issue-d",
      "issue-e",
    ]);
  });

  it("clamps a page number past the pager's last page", () => {
    const loaded = walk({ documents: rows, hasMore: false });
    const { result } = renderWindow(loaded);
    act(() => result.current.pagination?.onPageChange(99));
    expect(result.current.pagination?.page).toBe(2);
    act(() => result.current.pagination?.onPageChange(-3));
    expect(result.current.pagination?.page).toBe(0);
  });
});
