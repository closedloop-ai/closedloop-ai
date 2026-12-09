import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import { normalizeCommandComponentKey } from "@repo/lib/sessions/command-user-turn-id";
import { slashKeyBareName } from "@repo/lib/sessions/skill-shadow-identity";

export function groupComponentUsageByComponent(
  components: SyncedComponentUsage[] | undefined,
  keyOf: (usage: SyncedComponentUsage) => string
): SyncedComponentUsage[][] {
  if (!components || components.length === 0) {
    return [];
  }
  const byComponent = new Map<string, SyncedComponentUsage[]>();
  for (const usage of components) {
    const key = keyOf(usage);
    const existing = byComponent.get(key);
    if (existing) {
      existing.push(usage);
    } else {
      byComponent.set(key, [usage]);
    }
  }
  return [...byComponent.values()];
}

export function componentUsageMergeKey(usage: SyncedComponentUsage): string {
  if (usage.componentKind === AgentComponentKind.Command) {
    const bareName = slashKeyBareName(
      normalizeCommandComponentKey(usage.componentKey)
    );
    if (bareName) {
      return `${FOLD_FAMILY_KEY_PREFIX}${bareName}`;
    }
  }
  if (usage.componentKind === AgentComponentKind.Skill) {
    return `${FOLD_FAMILY_KEY_PREFIX}${usage.componentKey}`;
  }
  return componentUsageWireKey(usage);
}

export function componentUsageWireKey(usage: SyncedComponentUsage): string {
  return `${usage.componentKind}\u0000${usage.componentKey}`;
}

const FOLD_FAMILY_KEY_PREFIX = "\u0000fold\u0000";

export function componentUsageGroupRowCount(
  group: SyncedComponentUsage[]
): number {
  return group.length;
}
