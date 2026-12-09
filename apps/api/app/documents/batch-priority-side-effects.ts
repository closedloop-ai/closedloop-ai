import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { AuditAction } from "@repo/api/src/types/audit";
import type { Priority } from "@repo/api/src/types/common";
import { ArtifactPriorityCommitResult } from "@repo/api/src/types/priority-contract";
import type { TransactionClient } from "@repo/database";
import type { z } from "zod";
import { buildBulkArtifactMutationAuditEvents } from "@/app/audit/artifact-mutation-audit-event";
import {
  dispatchAuditEvents,
  userAuditActor,
} from "@/app/audit/audit-emit-service";
import { searchIndexService } from "@/app/search/search-index-service";
import {
  type ActivityActor,
  captureBatchPriorityChange,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { captureArtifactPriorityChangeAnalytics } from "@/lib/artifact-priority-analytics";
import {
  SEARCH_ENTITY_TYPE_BY_ARTIFACT_TYPE,
  type SinglePriorityArtifactType,
} from "./single-priority-side-effects";
import type { batchUpdatePriorityValidator } from "./validators";

type BatchPriorityEditSurface = z.infer<
  typeof batchUpdatePriorityValidator
>["surface"];

export type BatchPrioritySideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  priority: Priority | null;
  surface: BatchPriorityEditSurface;
  changedIds: string[];
  beforePriorities: ReadonlyMap<string, Priority | null>;
  transactionId: string;
  reportNoChange?: boolean;
  artifactType?: SinglePriorityArtifactType;
};

export function captureBatchPriorityActivity(
  tx: TransactionClient,
  input: BatchPrioritySideEffectInput
): Promise<void> {
  return captureBatchPriorityChange({
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    transactionId: input.transactionId,
    provenance: batchPriorityAnalyticsContext(input).provenance,
    preserveProvenanceOmission: true,
    changes: input.changedIds.map((id) => ({
      artifactId: id,
      before: input.beforePriorities.get(id) ?? null,
      after: input.priority,
    })),
  });
}

export function emitBatchPrioritySideEffects(
  input: BatchPrioritySideEffectInput
): void {
  const {
    authMethod,
    beforePriorities,
    changedIds,
    priority,
    surface,
    transactionId,
    user,
  } = input;

  const actor = userAuditActor(user.id);
  try {
    dispatchAuditEvents(
      buildBulkArtifactMutationAuditEvents({
        organizationId: user.organizationId,
        actor,
        changes: changedIds.map((id) => ({
          action: AuditAction.DocumentPriorityChanged,
          objectId: id,
          before: beforePriorities.get(id) ?? null,
          after: priority,
        })),
        transactionId,
      })
    );
  } catch {}

  try {
    refreshBatchPrioritySearchProjection(input);
  } catch {}

  if (
    surface !== undefined &&
    authMethod !== "api_key" &&
    changedIds.length > 0
  ) {
    try {
      captureArtifactPriorityChangeAnalytics({
        organizationId: user.organizationId,
        userId: user.id,
        surface,
        result: ArtifactPriorityCommitResult.Committed,
        to: priority,
        artifactCount: changedIds.length,
      });
    } catch {}
  }

  if (changedIds.length === 0 && input.reportNoChange === false) {
    return;
  }
  batchPriorityAnalyticsContext(input).capture({
    field: ArtifactFieldEditField.Priority,
    result:
      changedIds.length === 0
        ? ArtifactFieldEditOutcome.NoChange
        : ArtifactFieldEditOutcome.Committed,
    after: priority,
    ...(changedIds.length === 0 ? {} : { artifactCount: changedIds.length }),
  });
}

function batchPriorityAnalyticsContext(input: BatchPrioritySideEffectInput) {
  return createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    authMethod: input.authMethod,
    surface: input.surface,
    commitGroupId: input.transactionId,
  });
}

function refreshBatchPrioritySearchProjection(
  input: BatchPrioritySideEffectInput
): void {
  if (input.artifactType === undefined) {
    return;
  }
  searchIndexService.updatePriorityManyAfterCommit(
    {
      organizationId: input.user.organizationId,
      entityType: SEARCH_ENTITY_TYPE_BY_ARTIFACT_TYPE[input.artifactType],
    },
    input.changedIds,
    input.priority
  );
}
