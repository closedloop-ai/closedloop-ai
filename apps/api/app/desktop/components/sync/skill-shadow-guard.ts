import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import type { TransactionClient } from "@repo/database";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";
import { indexKeyLookupCandidates } from "@/lib/index-key-lookup";
import { skillShadowBareName } from "@/lib/skill-shadow";

type SyncedComponent = DesktopAgentComponentsPayload["components"][number];

export async function dropSkillShadowedCommands(
  db: TransactionClient,
  components: SyncedComponent[],
  computeTargetId: string
): Promise<SyncedComponent[]> {
  const shadowCandidates = new Map<SyncedComponent, string>();
  for (const component of components) {
    const bareName = inventoryShadowBareName(component);
    if (bareName) {
      shadowCandidates.set(component, bareName);
    }
  }
  if (shadowCandidates.size === 0) {
    return components;
  }

  const resolvedSkillKeys = await resolvedSkillKeysForTarget(
    db,
    components,
    computeTargetId,
    [...new Set(shadowCandidates.values())]
  );
  return components.filter((component) => {
    const bareName = shadowCandidates.get(component);
    return !(bareName && resolvedSkillKeys.has(bareName));
  });
}

function inventoryShadowBareName(component: SyncedComponent): string | null {
  if (
    (component.resolvedState ?? ComponentResolvedState.Unresolved) ===
    ComponentResolvedState.Resolved
  ) {
    return null;
  }
  if (component.content != null) {
    return null;
  }
  return skillShadowBareName(component.componentKind, component.componentKey);
}

async function resolvedSkillKeysForTarget(
  db: TransactionClient,
  components: SyncedComponent[],
  computeTargetId: string,
  bareNames: string[]
): Promise<Set<string>> {
  const resolved = new Set<string>();
  for (const component of components) {
    if (
      component.componentKind === AgentComponentKind.Skill &&
      component.resolvedState === ComponentResolvedState.Resolved &&
      component.componentKey
    ) {
      resolved.add(component.componentKey);
    }
  }
  const bareNameByStoredKey = new Map<string, string>();
  for (const bareName of bareNames) {
    for (const candidate of indexKeyLookupCandidates(bareName)) {
      bareNameByStoredKey.set(candidate, bareName);
    }
  }
  const stored = await db.agentComponent.findMany({
    where: {
      computeTargetId,
      componentKind: AgentComponentKind.Skill,
      resolvedState: ComponentResolvedState.Resolved,
      componentKey: { in: [...bareNameByStoredKey.keys()] },
    },
    select: { componentKey: true },
  });
  for (const row of stored) {
    const bareName = row.componentKey
      ? bareNameByStoredKey.get(row.componentKey)
      : undefined;
    if (bareName) {
      resolved.add(bareName);
    }
  }
  return resolved;
}
