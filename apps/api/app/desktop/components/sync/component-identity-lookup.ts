import type { TransactionClient } from "@repo/database";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";
import { resolveByAnyIndexKey } from "@/lib/index-key-lookup";
import {
  countProjected,
  projectIndexKey,
  projectNullableIndexKey,
} from "@/lib/index-key-projection";

export type SyncedComponent =
  DesktopAgentComponentsPayload["components"][number];

export function toComponentIndexKeys(component: SyncedComponent) {
  const componentKind = projectIndexKey(component.componentKind);
  const externalComponentId = projectIndexKey(component.externalId);
  const componentKey = projectNullableIndexKey(component.componentKey);
  const contentHash = projectNullableIndexKey(component.contentHash);
  return {
    componentKind,
    externalComponentId,
    componentKey,
    contentHash,
    projectedCount: countProjected(
      componentKind,
      externalComponentId,
      componentKey,
      contentHash
    ),
  };
}

export type StoredComponentIdentity = {
  componentKind: string;
  externalComponentId: string;
  componentKey: string | null;
};

export async function resolveStoredComponentIdentity(
  db: TransactionClient,
  computeTargetId: string,
  component: SyncedComponent
): Promise<StoredComponentIdentity> {
  const indexKeys = toComponentIndexKeys(component);
  const projected: StoredComponentIdentity = {
    componentKind: indexKeys.componentKind.value,
    externalComponentId: indexKeys.externalComponentId.value,
    componentKey: indexKeys.componentKey.value,
  };
  if (
    !(
      indexKeys.componentKind.projected ||
      indexKeys.externalComponentId.projected ||
      indexKeys.componentKey.projected
    )
  ) {
    return projected;
  }
  const found = await resolveByAnyIndexKey(component.componentKind, (kind) =>
    resolveByAnyIndexKey(component.externalId, (externalComponentId) =>
      db.agentComponent.findUnique({
        where: {
          computeTargetId_componentKind_externalComponentId: {
            computeTargetId,
            componentKind: kind,
            externalComponentId,
          },
        },
        select: {
          componentKind: true,
          externalComponentId: true,
          componentKey: true,
        },
      })
    )
  );
  return found?.record.record ?? projected;
}
