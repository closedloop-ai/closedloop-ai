import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import type { ProjectArtifactPlacementSource } from "@repo/api/src/types/project-artifact-placement";
import type { TransactionClient } from "@repo/database";
import {
  movedDescendantCount,
  type PlacementPlan,
  writtenArtifactIds,
} from "@/app/documents/project-artifact-placement-persistence";
import type { PlacementActivityReceipt } from "@/app/documents/project-artifact-placement-receipt";
import type { PlacementActor } from "@/app/documents/project-artifact-placement-service-support";
import { captureBatchProjectChange } from "@/lib/artifact-activity-capture";
import {
  ArtifactActivityCaptureStage,
  reportArtifactActivityCaptureFailure,
} from "@/lib/observability/artifact-activity-capture-telemetry";

export async function recordPlacementActivity(
  tx: TransactionClient,
  organizationId: string,
  actor: PlacementActor,
  transactionId: string,
  undoOfTransactionId: string | undefined,
  plan: PlacementPlan,
  source: ProjectArtifactPlacementSource,
  receipt?: PlacementActivityReceipt
): Promise<void> {
  const beforeById = new Map(
    plan.beforeState.map((row) => [row.artifactId, row])
  );
  const restoredById = new Map(
    (plan.restoreState?.rankRows ?? []).map((row) => [row.artifactId, row])
  );
  const actorType =
    actor.authMethod === "api_key"
      ? ArtifactActivityActorType.Agent
      : ArtifactActivityActorType.User;
  const data = plan.sourceArtifactIds.map((artifactId, index) => {
    const restored = restoredById.get(artifactId);
    const after =
      plan.mode === "restore" && restored
        ? {
            field: "placement",
            projectId: restored.projectId,
            parentId: restored.parentId,
            sortOrder: restored.sortOrder,
            source,
            movedDescendantCount: movedDescendantCount(plan),
          }
        : {
            field: "placement",
            projectId: plan.placement.destinationProjectId,
            parentId: plan.destinationParentId,
            position: plan.placement.position,
            targetArtifactId: plan.placement.targetArtifactId ?? null,
            source,
            movedDescendantCount: movedDescendantCount(plan),
          };
    return {
      organizationId,
      artifactId,
      actorType,
      actorId: actor.userId,
      action: ArtifactActivityAction.FieldChange,
      before: {
        field: "placement",
        projectId: beforeById.get(artifactId)?.projectId ?? null,
        parentId: beforeById.get(artifactId)?.parentId ?? null,
        sortOrder: beforeById.get(artifactId)?.sortOrder ?? null,
        source,
        movedDescendantCount: movedDescendantCount(plan),
      },
      after: index === 0 && receipt ? { ...after, receipt } : after,
      transactionId,
      undoOfTransactionId,
    };
  });
  try {
    const inserted = await tx.artifactActivityEvent.createMany({ data });
    if (inserted.count !== data.length) {
      throw new Error(
        "Placement activity receipts did not reconcile with committed artifacts."
      );
    }
  } catch (error) {
    reportArtifactActivityCaptureFailure({
      stage: ArtifactActivityCaptureStage.BatchProject,
      organizationId,
      userId: actor.userId,
      rolledBackReceiptCount: data.length,
      commitGroupId: transactionId,
      ...(undoOfTransactionId
        ? { undoOfCommitGroupId: undoOfTransactionId }
        : {}),
      error,
    });
    throw error;
  }
}

export async function captureMovedProjectChanges(
  tx: TransactionClient,
  organizationId: string,
  actor: PlacementActor,
  transactionId: string,
  plan: PlacementPlan
): Promise<void> {
  const beforeById = new Map(
    plan.beforeState.map((row) => [row.artifactId, row.projectId])
  );
  const restoredById = new Map(
    (plan.restoreState?.rankRows ?? []).map((row) => [
      row.artifactId,
      row.projectId,
    ])
  );
  const artifactIds =
    plan.mode === "restore"
      ? (plan.restoreState?.rankRows.map((row) => row.artifactId) ?? [])
      : writtenArtifactIds(plan);
  await captureBatchProjectChange({
    tx,
    organizationId,
    actor,
    transactionId,
    changes: artifactIds.map((artifactId) => ({
      artifactId,
      before: beforeById.get(artifactId) ?? null,
      after:
        plan.mode === "restore"
          ? (restoredById.get(artifactId) ?? null)
          : plan.placement.destinationProjectId,
    })),
  });
}
