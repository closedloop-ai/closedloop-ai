import type {
  TokenEventCostPoint,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { formatTraceCostForDisplay } from "./trace-cost-format";

const COST_BEARING_TYPES = new Set(["prompt", "say", "tools", "subagent"]);

type CostBearingItem = Extract<
  TurnItem,
  { type: "prompt" | "say" | "tools" | "subagent" }
>;

type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

export type SubagentCostSpan = {
  externalAgentId: string | null;
  startMs: number;
  endMs: number;
  item: SubagentItem;
};

export function isCostBearingItem(item: TurnItem): item is CostBearingItem {
  return COST_BEARING_TYPES.has(item.type);
}

function findAttributionTarget(
  costBearing: CostBearingItem[],
  eventTMs: number
): number {
  let targetIndex = -1;
  for (let i = costBearing.length - 1; i >= 0; i--) {
    if (costBearing[i].tMs <= eventTMs) {
      targetIndex = i;
      break;
    }
  }
  if (targetIndex < 0 || costBearing[targetIndex].type === "prompt") {
    const searchFrom = Math.max(targetIndex, 0);
    for (let i = searchFrom; i < costBearing.length; i++) {
      if (costBearing[i].type !== "prompt") {
        return i;
      }
    }
    return 0;
  }
  return targetIndex;
}

function spanOverlapsAnother(
  span: SubagentCostSpan,
  spans: readonly SubagentCostSpan[]
): boolean {
  for (const other of spans) {
    if (other === span) {
      continue;
    }
    if (span.startMs < other.endMs && other.startMs < span.endMs) {
      return true;
    }
  }
  return false;
}

function ownedCostByAgent(
  tokenEvents: readonly TokenEventCostPoint[]
): Map<string, number> {
  const owned = new Map<string, number>();
  for (const event of tokenEvents) {
    const owner = event.agentExternalId;
    if (!owner) {
      continue;
    }
    const costUsd = event.costUsd ?? 0;
    if (costUsd === 0) {
      continue;
    }
    owned.set(owner, (owned.get(owner) ?? 0) + costUsd);
  }
  return owned;
}

function labelSubagentCosts(
  spans: readonly SubagentCostSpan[],
  ownedByAgent: Map<string, number>
): void {
  for (const span of spans) {
    const owner = span.externalAgentId;
    const ownedCost = owner == null ? undefined : ownedByAgent.get(owner);
    if (ownedCost !== undefined) {
      span.item.cost = formatTraceCostForDisplay(ownedCost);
      continue;
    }
    if (spanOverlapsAnother(span, spans)) {
      span.item.cost = null;
      continue;
    }
    const delta = span.item.costDelta ?? 0;
    span.item.cost = delta > 0 ? formatTraceCostForDisplay(delta) : null;
  }
}

export function attributeTokenEventCosts(
  items: TurnItem[],
  tokenEvents: readonly TokenEventCostPoint[] | undefined,
  subagentSpans: readonly SubagentCostSpan[]
): void {
  const costBearing = items.filter(isCostBearingItem);
  if (costBearing.length === 0) {
    return;
  }

  if (!tokenEvents || tokenEvents.length === 0) {
    return;
  }

  const deltas = new Map<number, number>();
  const sortedEvents = [...tokenEvents].sort((a, b) => a.tMs - b.tMs);

  for (const event of sortedEvents) {
    if (!Number.isFinite(event.tMs)) {
      continue;
    }
    const costUsd = event.costUsd ?? 0;
    if (costUsd === 0) {
      continue;
    }

    const targetIndex = findAttributionTarget(costBearing, event.tMs);
    deltas.set(targetIndex, (deltas.get(targetIndex) ?? 0) + costUsd);
  }

  let cumulative = 0;
  for (let i = 0; i < costBearing.length; i++) {
    const item = costBearing[i];
    const delta = deltas.get(i) ?? 0;
    cumulative += delta;
    item.costDelta = delta;
    item.cum = cumulative;
  }

  labelSubagentCosts(subagentSpans, ownedCostByAgent(sortedEvents));
}
