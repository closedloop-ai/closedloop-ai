import type { TurnItem } from "@repo/api/src/types/agent-session";
import {
  formatTraceCostPrecise,
  formatTraceCostUsd,
} from "@repo/lib/sessions/trace-cost-format";
import type {
  SessionTraceItem,
  TraceGroup,
  TraceMessageSegment,
} from "./trace-groups";
import { getTraceOccurrenceKey } from "./trace-occurrence-key";

export function traceGroupContainsRow(
  group: Extract<TraceGroup, { kind: "msg" }>,
  row: number | null | undefined
): boolean {
  if (row == null) {
    return false;
  }
  if (group.row === row) {
    return true;
  }
  return group.segments.some((segment) => getSegmentRow(segment) === row);
}

function getSegmentRow(segment: TraceMessageSegment): number | null {
  if (segment.type === "text") {
    return segment.row;
  }
  return segment.item._row;
}

export function buildTraceToolRows(
  tools: Extract<TurnItem, { type: "tools" }>["items"]
): TraceToolRow[] {
  const keyCounts = new Map<string, number>();
  return tools.map((tool) => {
    const baseKey = `${tool.label}-${tool.detail}-${tool.err ? "error" : "ok"}`;
    return {
      key: getTraceOccurrenceKey(baseKey, keyCounts),
      tool,
    };
  });
}

type TraceToolRow = {
  key: string;
  tool: Extract<TurnItem, { type: "tools" }>["items"][number];
};

export function getTraceGroupKey(group: TraceGroup): string {
  if (group.kind === "inlineNotice") {
    return `notice-${group.notice.lineNumber}`;
  }
  if (group.kind === "event") {
    return `event-${group.row}`;
  }
  if (group.kind === "end") {
    return `end-${group.item.text}`;
  }
  if (group.kind === "reason") {
    return `reason-${group.row}`;
  }
  if (group.kind === "idle") {
    return `idle-${group.ordinal}`;
  }
  return `msg-${group.row}`;
}

export function getTraceVersion(items: readonly SessionTraceItem[]): string {
  return items
    .map((item) => {
      if ("text" in item) {
        const row = "_row" in item ? item._row : "end";
        return `${row}:${item.text}`;
      }
      return "_row" in item ? `${item._row}:${item.type}` : item.type;
    })
    .join("|");
}

function groupRowOf(group: TraceGroup): number | null {
  if (
    group.kind === "end" ||
    group.kind === "idle" ||
    group.kind === "inlineNotice"
  ) {
    return null;
  }
  return group.row;
}

export function groupIndexForRow(
  groups: readonly TraceGroup[],
  row: number
): number | null {
  let bestIndex: number | null = null;
  let bestRow = Number.NEGATIVE_INFINITY;
  let firstIndex: number | null = null;
  for (const [index, group] of groups.entries()) {
    const groupRow = groupRowOf(group);
    if (groupRow == null) {
      continue;
    }
    if (
      groupRow === row ||
      (group.kind === "msg" && traceGroupContainsRow(group, row))
    ) {
      return index;
    }
    if (firstIndex == null) {
      firstIndex = index;
    }
    if (groupRow <= row && groupRow > bestRow) {
      bestRow = groupRow;
      bestIndex = index;
    }
  }
  return bestIndex ?? firstIndex;
}

export function computeGroupCostLabel(
  human: boolean,
  group: Extract<TraceGroup, { kind: "msg" }>
): { cost: string | null; cumulativeTitle: string | undefined } {
  const delta = group.costDelta ?? 0;
  const hasDelta = !human && delta > 0;
  const hasCumFallback =
    !(human || hasDelta) &&
    group.costDelta === undefined &&
    group.cumulativeCost != null &&
    group.cumulativeCost > 0;
  let cost: string | null = null;
  if (hasDelta) {
    cost = formatTraceCostPrecise(delta);
  } else if (hasCumFallback) {
    cost = formatTraceCostPrecise(group.cumulativeCost!);
  }
  const cumulativeTitle =
    hasDelta && group.cumulativeCost != null && group.cumulativeCost > 0
      ? `Cumulative: ${formatTraceCostUsd(group.cumulativeCost)}`
      : undefined;
  return { cost, cumulativeTitle };
}

export type TraceToolItem = Extract<
  TurnItem,
  { type: "tools" }
>["items"][number];
