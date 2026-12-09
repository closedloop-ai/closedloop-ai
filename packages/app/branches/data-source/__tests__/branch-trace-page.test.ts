import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  type BranchTraceState,
} from "@repo/api/src/types/branch-trace";
import { BranchTracePageMode } from "@repo/api/src/types/branch-trace-paging";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { readBranchTracePage } from "../branch-trace-page";
import type { BranchTracePageOptions } from "../branches-data-source";

const CURSOR = `v1:${"a".repeat(64)}:100`;
const NEXT_CURSOR = `v1:${"b".repeat(64)}:200`;
const ITEM = { type: "end" as const, sessionId: "s-1", text: "page item" };
const OVERVIEW_ITEM = { type: "end" as const, sessionId: "s-1", text: "ov" };
const COMPLETE_RESULT: BranchTraceResult = {
  items: [{ type: "end", sessionId: "s-9", text: "complete" }],
  ...traceState(),
};

describe("readBranchTracePage", () => {
  it("requests a cursor page and merges trace state, items and paging", async () => {
    const { get, spy, complete } = harness(
      page({ branchId: "br/1", hasMore: true, nextCursor: NEXT_CURSOR })
    );

    const result = await readBranchTracePage(get, complete, "br/1");

    expect(spy).toHaveBeenCalledWith(
      `/branches/br%2F1/trace?pageMode=${BranchTracePageMode.Cursor}&limit=100`,
      { signal: undefined }
    );
    expect(result).toEqual({
      ...traceState(),
      items: [ITEM],
      nextCursor: NEXT_CURSOR,
      overviewItems: [OVERVIEW_ITEM],
    });
    expect(complete).not.toHaveBeenCalled();
  });

  it("sends the cursor and accepts a continuation page without overview items", async () => {
    const { get, spy, complete } = harness(page({ overviewItems: undefined }));

    const result = await readBranchTracePage(get, complete, "br-1", {
      cursor: CURSOR,
    });

    expect(spy.mock.calls[0]?.[0]).toBe(
      `/branches/br-1/trace?pageMode=cursor&limit=100&cursor=${encodeURIComponent(CURSOR)}`
    );
    expect(result.items).toEqual([ITEM]);
    expect(result.overviewItems).toBeUndefined();
  });

  it("falls back to the complete read on a first-page 400", async () => {
    const get = rejectingGet(new ApiError("bad", 400));
    const complete = completeFn();
    const options: BranchTracePageOptions = {};

    await expect(
      readBranchTracePage(get, complete, "br-1", options)
    ).resolves.toBe(COMPLETE_RESULT);
    expect(complete).toHaveBeenCalledWith("br-1", options);
  });

  it.each([
    ["a 400 on a cursor page", new ApiError("bad", 400), { cursor: CURSOR }],
    ["a first-page 500", new ApiError("boom", 500), {}],
    ["a non-ApiError", new Error("net"), {}],
  ])("rethrows %s", async (_label, error, options) => {
    const complete = completeFn();

    await expect(
      readBranchTracePage(rejectingGet(error), complete, "br-1", options)
    ).rejects.toBe(error);
    expect(complete).not.toHaveBeenCalled();
  });

  it("throws the abort reason instead of falling back when the signal aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("aborted");
    controller.abort(reason);
    const complete = completeFn();

    await expect(
      readBranchTracePage(
        rejectingGet(new ApiError("bad", 400)),
        complete,
        "br-1",
        { signal: controller.signal }
      )
    ).rejects.toBe(reason);
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    ["an unparseable body", "nope"],
    ["a different branch", page({ branchId: "other" })],
    ["a non-organization scope", page({ viewerScope: "self" })],
    ["missing trace state", page({ traceState: undefined })],
    ["malformed trace state", page({ traceState: { junk: true } })],
    ["an invalid cursor", page({ hasMore: true, nextCursor: "bad" })],
    ["hasMore without a cursor", page({ hasMore: true })],
    ["a cursor without hasMore", page({ nextCursor: NEXT_CURSOR })],
    [
      "hasMore with no items",
      page({ hasMore: true, nextCursor: NEXT_CURSOR, items: [] }),
    ],
    ["a first page without overview items", page({ overviewItems: undefined })],
  ])("first page: falls back to complete on %s", async (_label, body) => {
    const { get, complete } = harness(body);

    await expect(readBranchTracePage(get, complete, "br-1")).resolves.toBe(
      COMPLETE_RESULT
    );
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a different branch", page({ branchId: "other" })],
    ["hasMore without a cursor", page({ hasMore: true })],
  ])("cursor page: throws on %s", async (_label, body) => {
    const { get, complete } = harness(body);

    await expect(
      readBranchTracePage(get, complete, "br-1", { cursor: CURSOR })
    ).rejects.toThrow("Failed to fetch branch trace");
    expect(complete).not.toHaveBeenCalled();
  });
});

function traceState(): BranchTraceState {
  return {
    sessions: [],
    qualifyingSessionCount: 0,
    completeness: { state: BranchTraceCompletenessState.Complete },
    aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
  };
}

function page(overrides: Record<string, unknown> = {}) {
  return {
    branchId: "br-1",
    viewerScope: BranchViewerScope.Organization,
    items: [ITEM],
    hasMore: false,
    traceState: traceState(),
    overviewItems: [OVERVIEW_ITEM],
    ...overrides,
  };
}

function completeFn() {
  return vi.fn((_id: string, _options?: BranchTracePageOptions) =>
    Promise.resolve(COMPLETE_RESULT)
  );
}

type Get = <T>(path: string, options?: RequestInit) => Promise<T>;

function harness(body: unknown) {
  const spy = vi.fn((_path: string, _options?: RequestInit) => body);
  const get: Get = <T>(path: string, options?: RequestInit) =>
    Promise.resolve(spy(path, options) as T);
  return { get, spy, complete: completeFn() };
}

function rejectingGet(error: unknown): Get {
  return () => Promise.reject(error);
}
