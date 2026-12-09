import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";

export function everySessionHasCustomFieldProjection(
  items: readonly AgentSessionListItem[]
): boolean {
  return items.every((item) => item.customFields !== undefined);
}
