import type { TurnItem } from "@repo/api/src/types/agent-session";

export function toolRows(turnItems: readonly TurnItem[] | undefined) {
  return (turnItems ?? []).flatMap((item) =>
    item.type === "tools" ? item.items : []
  );
}

export function turnRowAttribution(
  item: TurnItem
): (string | null | undefined)[] {
  if (item.type === "prompt") {
    return [item.type, item.actor.human];
  }
  if (item.type === "say") {
    return [item.type, item.model];
  }
  if (item.type === "tools") {
    return [item.type, item.items[0]?.label, item.items[0]?.detail];
  }
  return [item.type];
}

export function projectedEventRowCount(
  turnItems: readonly TurnItem[] | undefined
): number {
  return (turnItems ?? []).reduce(
    (total, item) => total + (item.type === "tools" ? item.items.length : 1),
    0
  );
}
