import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AuditAction } from "@repo/api/src/types/audit";
import type { TransactionClient } from "@repo/database";
import { buildBulkArtifactMutationAuditEvents } from "@/app/audit/artifact-mutation-audit-event";
import {
  dispatchAuditEvents,
  userAuditActor,
} from "@/app/audit/audit-emit-service";
import {
  type ActivityActor,
  type BatchProjectChange,
  captureBatchProjectChange,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";

export type BatchMoveSideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  projectChanges: BatchProjectChange[];
  transactionId: string;
  surface?: ArtifactStatusEditSurface;
};

export function emitBatchMoveSideEffects(
  input: BatchMoveSideEffectInput
): void {
  const { projectChanges, transactionId, user } = input;

  const moved = movedRows(projectChanges);

  const actor = userAuditActor(user.id);
  try {
    dispatchAuditEvents(
      buildBulkArtifactMutationAuditEvents({
        organizationId: user.organizationId,
        actor,
        changes: moved.map((change) => ({
          action: AuditAction.ArtifactProjectChanged,
          objectId: change.artifactId,
          before: change.before,
          after: change.after,
        })),
        transactionId,
      })
    );
  } catch {}
  const target = projectChanges[0]?.after;
  batchMoveAnalyticsContext(input).capture({
    field: ArtifactFieldEditField.ProjectId,
    result:
      moved.length === 0
        ? ArtifactFieldEditOutcome.NoChange
        : ArtifactFieldEditOutcome.Committed,
    ...(target === undefined ? {} : { after: target }),
    artifactCount: moved.length,
  });
}

export function captureBatchMoveActivity(
  tx: TransactionClient,
  input: BatchMoveSideEffectInput
): Promise<void> {
  return captureBatchProjectChange({
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    changes: movedRows(input.projectChanges),
    transactionId: input.transactionId,
    provenance: batchMoveAnalyticsContext(input).provenance,
    ...(input.surface === undefined
      ? { preserveProvenanceOmission: true }
      : {}),
  });
}

function movedRows(projectChanges: BatchProjectChange[]): BatchProjectChange[] {
  return projectChanges.filter((change) => change.before !== change.after);
}

function batchMoveAnalyticsContext(input: BatchMoveSideEffectInput) {
  return createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    surface: input.surface,
    authMethod: input.authMethod,
    commitGroupId: input.transactionId,
  });
}
