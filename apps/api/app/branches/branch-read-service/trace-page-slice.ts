import type {
  BranchTraceResponse,
  BranchTraceResult,
  BranchTraceState,
} from "@repo/api/src/types/branch-trace";
import type { BranchTracePageResult } from "@repo/api/src/types/branch-trace-paging";
import { clamp } from "@repo/api/src/utils/math";
import type { BranchTraceQuery } from "../branch-list-query";

export const BRANCH_TRACE_DEFAULT_LIMIT = 50;
export const BRANCH_TRACE_MAX_LIMIT = 100;

export type TracePage = Pick<
  BranchTraceResponse,
  "items" | "hasMore" | "nextCursor" | "overviewItems" | "reset"
> & { traceState: BranchTraceState };

export function pageTrace(
  trace: BranchTraceResult,
  version: string,
  query: BranchTraceQuery
): TracePage {
  if ("complete" in query) {
    return {
      items: trace.items,
      hasMore: false,
      traceState: traceStateOf(trace),
    };
  }
  const limit = clamp(query.limit, 1, BRANCH_TRACE_MAX_LIMIT);
  const cursorMode = "pageMode" in query;
  const cursorParts = cursorMode ? query.cursor?.split(":") : undefined;
  const reset = cursorParts !== undefined && cursorParts[1] !== version;
  const cursorOffset = cursorParts && !reset ? Number(cursorParts[2]) : 0;
  const offset = cursorMode ? cursorOffset : Math.max(0, query.offset);
  const items = trace.items.slice(offset, offset + limit);
  return {
    items,
    hasMore: offset + limit < trace.items.length,
    ...(cursorMode
      ? {
          ...(offset + limit < trace.items.length
            ? { nextCursor: `v1:${version}:${offset + limit}` }
            : {}),
          ...(offset === 0
            ? { overviewItems: trace.items.map(withoutToolBodies) }
            : {}),
          ...(reset ? { reset: true as const } : {}),
        }
      : {}),
    traceState: traceStateOf(trace),
  };
}

export function toTracePageResult(page: TracePage): BranchTracePageResult {
  const { traceState, hasMore: _hasMore, ...paging } = page;
  return { ...traceState, ...paging };
}

function traceStateOf(trace: BranchTraceResult): BranchTraceState {
  return {
    sessions: trace.sessions,
    qualifyingSessionCount: trace.qualifyingSessionCount,
    completeness: trace.completeness,
    aggregateCompleteness: trace.aggregateCompleteness,
  };
}

function withoutToolBodies(item: BranchTraceResult["items"][number]) {
  if (item.type === "tools") {
    const { items: _bodies, ...overview } = item;
    return overview;
  }
  return item;
}
