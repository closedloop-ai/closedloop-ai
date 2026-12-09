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
  captureBatchProjectChange,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import type { BulkAssignChange } from "./session-write-service";

export type BulkAssignSideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  changes: BulkAssignChange[];
  transactionId: string;
};

export function emitBulkAssignSideEffects(
  input: BulkAssignSideEffectInput
): void {
  const { changes, transactionId, user } = input;

  const moved = movedAssignments(changes);
  if (moved.length === 0) {
    emitBulkAssignAnalytics(input, moved, ArtifactFieldEditOutcome.NoChange);
    return;
  }

  const action = AuditAction.ArtifactProjectChanged;

  const actor = userAuditActor(user.id);
  try {
    dispatchAuditEvents(
      buildBulkArtifactMutationAuditEvents({
        organizationId: user.organizationId,
        actor,
        changes: moved.map((change) => ({
          action,
          objectId: change.artifactId,
          before: change.before,
          after: change.after,
        })),
        transactionId,
      })
    );
  } catch {}

  emitBulkAssignAnalytics(input, moved, ArtifactFieldEditOutcome.Committed);
}

export function captureBulkAssignActivity(
  tx: TransactionClient,
  input: BulkAssignSideEffectInput
): Promise<void> {
  const moved = movedAssignments(input.changes);
  if (moved.length === 0) {
    return Promise.resolve();
  }
  const shared = {
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    changes: moved,
    transactionId: input.transactionId,
  };
  return captureBatchProjectChange(shared);
}

function movedAssignments(changes: BulkAssignChange[]): BulkAssignChange[] {
  return changes.filter((change) => change.before !== change.after);
}

function emitBulkAssignAnalytics(
  input: BulkAssignSideEffectInput,
  moved: BulkAssignChange[],
  result: ArtifactFieldEditOutcome
): void {
  const target = moved[0]?.after ?? input.changes[0]?.after;
  createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    surface: ArtifactStatusEditSurface.Bulk,
    authMethod: input.authMethod,
    commitGroupId: input.transactionId,
  }).capture({
    field: ArtifactFieldEditField.ProjectId,
    result,
    ...(target === undefined ? {} : { after: target }),
    ...(moved.length === 0 ? {} : { artifactCount: moved.length }),
  });
}
