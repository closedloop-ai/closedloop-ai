import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AuditAction } from "@repo/api/src/types/audit";
import type { TransactionClient } from "@repo/database";
import { buildBulkArtifactMutationAuditEvents } from "@/app/audit/artifact-mutation-audit-event";
import {
  dispatchAuditEvents,
  userAuditActor,
} from "@/app/audit/audit-emit-service";
import {
  type ActivityActor,
  captureBatchTagApplied,
  captureBatchTagRemoved,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";

export type BatchTagSideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  tagId: string;
  action:
    | typeof AuditAction.ArtifactTagApplied
    | typeof AuditAction.ArtifactTagRemoved;
  changedIds: readonly string[];
  transactionId: string;
};

export function emitBatchTagSideEffects(input: BatchTagSideEffectInput): void {
  const { action, changedIds, tagId, transactionId, user } = input;
  if (changedIds.length === 0) {
    emitTagEditAnalytics(input, ArtifactFieldEditOutcome.NoChange);
    return;
  }

  const actor = userAuditActor(user.id);
  try {
    dispatchAuditEvents(
      buildBulkArtifactMutationAuditEvents({
        organizationId: user.organizationId,
        actor,
        changes: changedIds.map((artifactId) => ({
          action,
          objectId: artifactId,
          tagId,
        })),
        transactionId,
      })
    );
  } catch {}
  emitTagEditAnalytics(input, ArtifactFieldEditOutcome.Committed);
}

export function captureBatchTagActivity(
  tx: TransactionClient,
  input: BatchTagSideEffectInput
): Promise<void> {
  if (input.changedIds.length === 0) {
    return Promise.resolve();
  }
  const common = {
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    tagId: input.tagId,
    transactionId: input.transactionId,
  };
  if (input.action === AuditAction.ArtifactTagRemoved) {
    return captureBatchTagRemoved({
      ...common,
      untaggedArtifactIds: input.changedIds,
    });
  }
  return captureBatchTagApplied({
    ...common,
    taggedArtifactIds: input.changedIds,
  });
}

function emitTagEditAnalytics(
  input: BatchTagSideEffectInput,
  result: ArtifactFieldEditOutcome
): void {
  createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    surface: ArtifactStatusEditSurface.Bulk,
    authMethod: input.authMethod,
    commitGroupId: input.transactionId,
  }).capture({
    field: ArtifactFieldEditField.Tag,
    result,
    before:
      input.action === AuditAction.ArtifactTagRemoved ? input.tagId : null,
    after: input.action === AuditAction.ArtifactTagRemoved ? null : input.tagId,
    ...(input.changedIds.length === 0
      ? {}
      : { artifactCount: input.changedIds.length }),
  });
}
