import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import {
  isAdmissibleCommandComponentKey,
  normalizeCommandComponentKey,
} from "@repo/lib/sessions/command-user-turn-id";
import type { DesktopAgentComponentsPayload } from "./desktop-agent-sessions-schema";
import { earliestTimestamp, latestTimestamp } from "./iso-timestamp-bounds";

type SyncedComponentRow = DesktopAgentComponentsPayload["components"][number];

export function admitComponentKey(
  componentKind: string,
  componentKey: string
): string | null {
  if (componentKind !== AgentComponentKind.Command) {
    return componentKey;
  }
  const normalized = normalizeCommandComponentKey(componentKey);
  return isAdmissibleCommandComponentKey(normalized) ? normalized : null;
}

export function admitSyncedCommandComponents(
  components: readonly SyncedComponentRow[]
): SyncedComponentRow[] {
  const admitted: SyncedComponentRow[] = [];
  for (const component of components) {
    if (component.componentKind !== AgentComponentKind.Command) {
      admitted.push(component);
      continue;
    }
    const externalId = admitComponentKey(
      component.componentKind,
      component.externalId
    );
    if (externalId === null) {
      continue;
    }
    if (component.componentKey == null) {
      admitted.push({ ...component, externalId });
      continue;
    }
    const componentKey = admitComponentKey(
      component.componentKind,
      component.componentKey
    );
    if (componentKey === null) {
      continue;
    }
    admitted.push({ ...component, componentKey, externalId });
  }
  return admitted;
}

export function admitSyncedCommandUsage(
  usages: readonly SyncedComponentUsage[]
): SyncedComponentUsage[] {
  const merged: SyncedComponentUsage[] = [];
  const indexByIdentity = new Map<string, number>();
  for (const usage of usages) {
    const componentKey = admitComponentKey(
      usage.componentKind,
      usage.componentKey
    );
    if (componentKey === null) {
      continue;
    }
    const reportedExternalId = usage.externalComponentId;
    const externalComponentId =
      reportedExternalId == null
        ? reportedExternalId
        : admitComponentKey(usage.componentKind, reportedExternalId);
    if (reportedExternalId != null && externalComponentId === null) {
      continue;
    }
    const next = { ...usage, componentKey, externalComponentId };
    const identity = `${next.componentKind}\u0000${componentKey}\u0000${next.gitBranch?.trim() ?? ""}`;
    const existingIndex = indexByIdentity.get(identity);
    if (existingIndex === undefined) {
      indexByIdentity.set(identity, merged.length);
      merged.push(next);
      continue;
    }
    merged[existingIndex] = mergeUsage(merged[existingIndex], next);
  }
  return merged;
}

function mergeUsage(
  left: SyncedComponentUsage,
  right: SyncedComponentUsage
): SyncedComponentUsage {
  return {
    ...left,
    invocations: left.invocations + right.invocations,
    errorCount: left.errorCount + right.errorCount,
    firstInvokedAt: earliestTimestamp(
      left.firstInvokedAt,
      right.firstInvokedAt
    ),
    lastInvokedAt: latestTimestamp(left.lastInvokedAt, right.lastInvokedAt),
    componentVersionHash:
      left.componentVersionHash ?? right.componentVersionHash,
  };
}
