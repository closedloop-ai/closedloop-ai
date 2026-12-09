import {
  INVOCATION_SYNC_MISSING_PARENTS_CATEGORY,
  type InvocationSyncMissingParents,
  type InvocationSyncParent,
  invocationSyncMissingParentsSchema,
} from "@repo/api/src/types/invocation-sync-diagnostics";
import { z } from "zod";
import type {
  AgentComponentInvocationSyncOutboxEntry,
  AgentComponentInvocationSyncSource,
} from "../agent-sync/agent-component-invocation-sync-service.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { buildDesktopClientVersionTrace } from "./desktop-client-version.js";
import { Observability } from "./observability.js";

export async function reportInvocationSyncMissingParents(input: {
  entries: AgentComponentInvocationSyncOutboxEntry[];
  computeTargetId: string;
  sessionSourceKey: string;
  source: AgentComponentInvocationSyncSource;
  canReport?: () => boolean;
}): Promise<void> {
  const diagnostics = await buildInvocationSyncMissingParents(input);
  gatewayLog.warn("component-invocation-sync", JSON.stringify(diagnostics));
  if (input.canReport && !input.canReport()) {
    return;
  }
  Observability.getTelemetryEmitter().emit({
    severity: "warn",
    category: INVOCATION_SYNC_MISSING_PARENTS_CATEGORY,
    message:
      "Invocation uploads were rejected because their parent sessions were not found in the cloud.",
    trace: {
      ...buildDesktopClientVersionTrace(),
      computeTargetId: input.computeTargetId,
    },
    diagnostics: { invocationSyncMissingParents: diagnostics },
  });
}

export async function buildInvocationSyncMissingParents(input: {
  entries: AgentComponentInvocationSyncOutboxEntry[];
  computeTargetId: string;
  sessionSourceKey: string;
  source: AgentComponentInvocationSyncSource;
}): Promise<InvocationSyncMissingParents> {
  const entries = input.entries.slice(0, 10);
  let parents: InvocationSyncParent[] = [];
  let parentReadFailed = false;
  if (input.source.loadInvocationSyncParents) {
    try {
      parents = await input.source.loadInvocationSyncParents(
        input.sessionSourceKey,
        entries.map((entry) => entry.part.externalSessionId)
      );
    } catch {
      parentReadFailed = true;
    }
  }
  const byId = new Map(
    parents.map((parent) => [parent.externalSessionId, parent])
  );
  return invocationSyncMissingParentsSchema.parse({
    computeTargetId: input.computeTargetId,
    sessionSourceKey: input.sessionSourceKey,
    observedAt: new Date().toISOString(),
    ...(parentReadFailed ? { parentReadFailed } : {}),
    parts: entries.map((entry) => {
      const createdAt = z.iso.datetime().safeParse(entry.createdAt);
      const parent = byId.get(entry.part.externalSessionId);
      return {
        externalSessionId: entry.part.externalSessionId,
        externalGenerationId: entry.part.externalGenerationId,
        partIndex: entry.part.partIndex,
        partHash: entry.part.partHash,
        attemptCount: entry.attemptCount,
        permanentAttemptCount: entry.permanentAttemptCount,
        ...(createdAt.success
          ? { createdAt: createdAt.data }
          : { createdAtInvalid: true }),
        ...(parent ? { parent } : {}),
      };
    }),
  });
}
