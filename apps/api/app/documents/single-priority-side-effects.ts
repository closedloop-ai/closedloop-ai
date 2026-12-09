import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { AuditAction } from "@repo/api/src/types/audit";
import type { Priority } from "@repo/api/src/types/common";
import {
  ArtifactPriorityCommitResult,
  type ArtifactPriorityEditSurface,
} from "@repo/api/src/types/priority-contract";
import { Status, type StatusCode } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { ArtifactType, type TransactionClient } from "@repo/database";
import { dispatchSingleArtifactMutationAudits } from "@/app/audit/single-artifact-mutation-audit";
import { searchIndexService } from "@/app/search/search-index-service";
import {
  type ActivityActor,
  captureBatchPriorityChange,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { captureArtifactPriorityChangeAnalytics } from "@/lib/artifact-priority-analytics";
import { ArtifactActivityCaptureStage } from "@/lib/observability/artifact-activity-capture-telemetry";
import type { UpdateArtifactPrioritySuccess } from "./artifact-bulk-priority-service";

export type SinglePriorityArtifactType =
  | typeof ArtifactType.SESSION
  | typeof ArtifactType.BRANCH;

export type SinglePrioritySideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  artifactId: string;
  artifactType: SinglePriorityArtifactType;
  priority: Priority | null;
  surface?: ArtifactPriorityEditSurface;
  written: UpdateArtifactPrioritySuccess;
};

export async function captureSinglePriorityActivity(
  tx: TransactionClient,
  input: SinglePrioritySideEffectInput
): Promise<void> {
  if (!input.written.changed) {
    return;
  }
  await captureBatchPriorityChange({
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    provenance: singlePriorityAnalyticsContext(input).provenance,
    changes: [
      {
        artifactId: input.artifactId,
        before: input.written.beforePriority,
        after: input.priority,
      },
    ],
    stage: ArtifactActivityCaptureStage.SingleUpdate,
  });
}

export function emitSinglePrioritySideEffects(
  input: SinglePrioritySideEffectInput
): void {
  singlePriorityAnalyticsContext(input).capture({
    field: ArtifactFieldEditField.Priority,
    result: input.written.changed
      ? ArtifactFieldEditOutcome.Committed
      : ArtifactFieldEditOutcome.NoChange,
    before: input.written.beforePriority,
    after: input.priority,
    artifactCount: 1,
  });
  if (!input.written.changed) {
    return;
  }
  dispatchSingleArtifactMutationAudits({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    changes: [
      {
        action: AuditAction.DocumentPriorityChanged,
        objectId: input.artifactId,
        before: input.written.beforePriority,
        after: input.priority,
      },
    ],
  });
  try {
    searchIndexService.updatePriorityAfterCommit(
      {
        organizationId: input.user.organizationId,
        entityType: SEARCH_ENTITY_TYPE_BY_ARTIFACT_TYPE[input.artifactType],
        entityId: input.artifactId,
      },
      input.priority
    );
  } catch {}
  if (input.surface === undefined || input.authMethod === "api_key") {
    return;
  }
  try {
    captureArtifactPriorityChangeAnalytics({
      organizationId: input.user.organizationId,
      userId: input.user.id,
      surface: input.surface,
      result: ArtifactPriorityCommitResult.Committed,
      from: input.written.beforePriority,
      to: input.priority,
      artifactCount: 1,
    });
  } catch {}
}

export function emitSinglePriorityRefusalAnalytics(
  input: Omit<SinglePrioritySideEffectInput, "written">,
  status: StatusCode
): void {
  const result =
    status === Status.Conflict
      ? ArtifactFieldEditOutcome.Conflict
      : ArtifactFieldEditOutcome.ValidationFailed;
  if (status !== Status.Conflict && status !== Status.BadRequest) {
    return;
  }
  singlePriorityAnalyticsContext(input).capture({
    field: ArtifactFieldEditField.Priority,
    result,
    after: input.priority,
    artifactCount: 1,
  });
}

function singlePriorityAnalyticsContext(
  input: Omit<SinglePrioritySideEffectInput, "written">
) {
  return createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    authMethod: input.authMethod,
    surface: input.surface,
  });
}

export const SEARCH_ENTITY_TYPE_BY_ARTIFACT_TYPE: Readonly<
  Record<SinglePriorityArtifactType, SearchEntityType>
> = {
  [ArtifactType.SESSION]: SearchEntityType.AgentSession,
  [ArtifactType.BRANCH]: SearchEntityType.Branch,
};
