import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";

type CostBearingTraceItem = Extract<
  SessionTraceItem,
  { type: "prompt" | "say" | "tools" | "subagent" }
>;

export function withPerTurnTraceCosts(
  items: readonly SessionTraceItem[]
): SessionTraceItem[] {
  const previousCostBySession = new Map<string, number>();
  return items.map((item) => {
    if (!isCostBearingItem(item)) {
      return item;
    }
    const sessionId = item.actor.sessionId;
    const previous = previousCostBySession.get(sessionId) ?? 0;
    const cumulative = finitePositiveCost(item.cum);
    const costDelta =
      cumulative != null && cumulative >= previous
        ? cumulative - previous
        : item.costDelta;
    if (cumulative != null && cumulative >= previous) {
      previousCostBySession.set(sessionId, cumulative);
    }
    return {
      ...item,
      costDelta,
      cum: 0,
    };
  });
}

function isCostBearingItem(
  item: SessionTraceItem
): item is CostBearingTraceItem {
  return (
    item.type === "prompt" ||
    item.type === "say" ||
    item.type === "tools" ||
    item.type === "subagent"
  );
}

function finitePositiveCost(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}
