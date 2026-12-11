import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import { BranchTracePageMode } from "@repo/api/src/types/branch-trace-paging";
import { describe, expect, it } from "vitest";
import {
  BRANCH_TRACE_MAX_LIMIT,
  pageTrace,
  toTracePageResult,
} from "./trace-page-slice";

const version = "a".repeat(64);
const complete = { state: BranchTraceCompletenessState.Complete };

describe("pageTrace", () => {
  it("clamps the limit to the trace maximum", () => {
    const trace = traceOf(BRANCH_TRACE_MAX_LIMIT + 5);
    const page = pageTrace(trace, version, {
      pageMode: BranchTracePageMode.Cursor,
      limit: BRANCH_TRACE_MAX_LIMIT + 5,
    });
    expect(page.items).toHaveLength(BRANCH_TRACE_MAX_LIMIT);
    expect(page.nextCursor).toBe(`v1:${version}:${BRANCH_TRACE_MAX_LIMIT}`);
  });

  it("resumes at the cursor offset and ends the trace without a cursor", () => {
    const trace = traceOf(5);
    const page = pageTrace(trace, version, {
      pageMode: BranchTracePageMode.Cursor,
      cursor: `v1:${version}:3`,
      limit: 2,
    });
    expect(page.items).toEqual(trace.items.slice(3, 5));
    expect(page.hasMore).toBe(false);
    expect(page).not.toHaveProperty("nextCursor");
  });

  it("carries the overview, without tool bodies, on the first page only", () => {
    const trace = traceOf(4);
    const first = pageTrace(trace, version, {
      pageMode: BranchTracePageMode.Cursor,
      limit: 2,
    });
    expect(first.overviewItems).toHaveLength(4);
    expect(first.overviewItems?.[0]).not.toHaveProperty("items");
    expect(first.items[0]).toHaveProperty("items");
    const second = pageTrace(trace, version, {
      pageMode: BranchTracePageMode.Cursor,
      cursor: first.nextCursor,
      limit: 2,
    });
    expect(second).not.toHaveProperty("overviewItems");
  });

  it("flattens a page into the shared trace shape", () => {
    const trace = traceOf(3);
    const result = toTracePageResult(
      pageTrace(trace, version, {
        pageMode: BranchTracePageMode.Cursor,
        limit: 2,
      })
    );
    expect(result).not.toHaveProperty("hasMore");
    expect(result).not.toHaveProperty("traceState");
    expect(result).toMatchObject({
      items: trace.items.slice(0, 2),
      sessions: trace.sessions,
      qualifyingSessionCount: trace.qualifyingSessionCount,
      completeness: trace.completeness,
      aggregateCompleteness: trace.aggregateCompleteness,
      nextCursor: `v1:${version}:2`,
    });
  });
});

function traceOf(count: number): BranchTraceResult {
  const items: MergedTraceItem[] = Array.from({ length: count }, (_, i) => ({
    type: "tools",
    sessionId: "session-a",
    t: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
    tMs: i,
    endMs: i,
    summary: `tool ${i}`,
    hasFail: false,
    failN: 0,
    items: [],
  }));
  return {
    items,
    sessions: [],
    qualifyingSessionCount: 1,
    completeness: complete,
    aggregateCompleteness: complete,
  };
}
