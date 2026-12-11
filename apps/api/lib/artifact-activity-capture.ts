import "server-only";

import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
  type ArtifactActivityActorType as ArtifactActivityActorTypeValue,
  buildStatusChangeSnapshots,
  type RecordActivityEventBatchRow,
  type RecordActivityEventInput,
} from "@repo/api/src/types/artifact-activity";
import {
  ArtifactFieldEditField,
  type ArtifactFieldEditReceiptContext,
  buildArtifactFieldEditSnapshots,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import {
  ArtifactStatusEditSurface,
  type ArtifactStatusProvenance,
} from "@repo/api/src/types/artifact-status-contract";
import type { JsonValue } from "@repo/api/src/types/common";
import type { TransactionClient } from "@repo/database";
import { artifactActivityService } from "@/app/documents/artifact-activity-service";
import { recordArtifactActivityChanges as recordChanges } from "@/lib/artifact-activity-recording";
import type { ArtifactEditAuthMethod } from "@/lib/auth/artifact-edit-auth-method";
import {
  ArtifactActivityCaptureStage,
  reportArtifactActivityCaptureFailure,
} from "@/lib/observability/artifact-activity-capture-telemetry";

export type ActivityActor = {
  userId: string;
  authMethod: ArtifactEditAuthMethod;
};

export type CapturedArtifactFields = {
  status: string;
  assigneeId: string | null;
  approverId: string | null;
  priority: string | null;
  title: string;
  dueDate: Date | null;
  projectId: string | null;
};

export function resolveActorType(
  authMethod: ActivityActor["authMethod"]
): ArtifactActivityActorTypeValue {
  return authMethod === "api_key"
    ? ArtifactActivityActorType.Agent
    : ArtifactActivityActorType.User;
}

type FieldChange = {
  action: RecordActivityEventInput["action"];
  before: JsonValue | null;
  after: JsonValue | null;
};

type DimensionedFieldChange = FieldChange & {
  field: ArtifactFieldEditField;
};

function toDateSnapshot(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function diffArtifactFields(
  before: CapturedArtifactFields,
  after: CapturedArtifactFields,
  provenance?: ArtifactStatusProvenance
): FieldChange[] {
  return diffArtifactFieldsWithDimensions(before, after, provenance).map(
    ({ field: _field, ...change }) => change
  );
}

function diffArtifactFieldsWithDimensions(
  before: CapturedArtifactFields,
  after: CapturedArtifactFields,
  provenance?: ArtifactStatusProvenance
): DimensionedFieldChange[] {
  const changes: DimensionedFieldChange[] = [];

  if (before.status !== after.status) {
    changes.push({
      field: ArtifactFieldEditField.Status,
      action: ArtifactActivityAction.StatusChange,
      ...buildStatusChangeSnapshots({
        before: before.status,
        after: after.status,
        provenance,
      }),
    });
  }

  if (before.assigneeId !== after.assigneeId) {
    changes.push({
      field: ArtifactFieldEditField.AssigneeId,
      action: ArtifactActivityAction.Assignment,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.AssigneeId,
        before: before.assigneeId,
        after: after.assigneeId,
        context: receiptContext(provenance),
      }),
    });
  }

  if (before.approverId !== after.approverId) {
    changes.push({
      field: ArtifactFieldEditField.ApproverId,
      action: ArtifactActivityAction.Assignment,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.ApproverId,
        before: before.approverId,
        after: after.approverId,
        context: receiptContext(provenance),
      }),
    });
  }

  if (before.priority !== after.priority) {
    changes.push({
      field: ArtifactFieldEditField.Priority,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.Priority,
        before: before.priority,
        after: after.priority,
        context: receiptContext(provenance),
      }),
    });
  }

  if (before.title !== after.title) {
    changes.push({
      field: ArtifactFieldEditField.Title,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.Title,
        before: before.title,
        after: after.title,
        context: receiptContext(provenance),
      }),
    });
  }

  const beforeDue = toDateSnapshot(before.dueDate);
  const afterDue = toDateSnapshot(after.dueDate);
  if (beforeDue !== afterDue) {
    changes.push({
      field: ArtifactFieldEditField.DueDate,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.DueDate,
        before: beforeDue,
        after: afterDue,
        context: receiptContext(provenance),
      }),
    });
  }

  if (before.projectId !== after.projectId) {
    changes.push({
      field: ArtifactFieldEditField.ProjectId,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.ProjectId,
        before: before.projectId,
        after: after.projectId,
        context: receiptContext(provenance),
      }),
    });
  }

  return changes;
}

export async function captureArtifactUpdate(params: {
  tx: TransactionClient;
  organizationId: string;
  artifactId: string;
  actor: ActivityActor;
  before: CapturedArtifactFields;
  after: CapturedArtifactFields;
  provenance?: ArtifactStatusProvenance;
  transactionId?: string;
  undoOfTransactionId?: string;
}): Promise<void> {
  const provenance =
    params.provenance ??
    (params.transactionId
      ? {
          surface: ArtifactStatusEditSurface.Board,
          commitGroupId: params.transactionId,
        }
      : undefined);
  const changes = diffArtifactFieldsWithDimensions(
    params.before,
    params.after,
    provenance
  );
  if (changes.length === 0) {
    return;
  }
  await recordChanges({
    tx: params.tx,
    organizationId: params.organizationId,
    artifactId: params.artifactId,
    actorType: resolveActorType(params.actor.authMethod),
    actorId: params.actor.userId,
    changes,
    stage: ArtifactActivityCaptureStage.SingleUpdate,
    surface: provenance?.surface,
    commitGroupId: provenance?.commitGroupId,
    undoOfCommitGroupId: params.undoOfTransactionId,
    ...(params.transactionId ? { transactionId: params.transactionId } : {}),
    ...(params.undoOfTransactionId
      ? { undoOfTransactionId: params.undoOfTransactionId }
      : {}),
  });
}

function recordBatchStatusChanges(params: {
  tx: TransactionClient;
  organizationId: string;
  actorType: ArtifactActivityActorTypeValue;
  actorId: string | null;
  moved: Array<{ artifactId: string; before: string; after: string }>;
  provenance?: ArtifactStatusProvenance;
  transactionId?: string;
  undoOfTransactionId?: string;
}): Promise<void> {
  return recordBatchEvents({
    tx: params.tx,
    organizationId: params.organizationId,
    stage: ArtifactActivityCaptureStage.BatchStatus,
    field: ArtifactFieldEditField.Status,
    ...(params.actorId === null ? {} : { userId: params.actorId }),
    surface: params.provenance?.surface,
    transactionId: params.transactionId,
    undoOfTransactionId: params.undoOfTransactionId,
    events: params.moved.map((change) => ({
      artifactId: change.artifactId,
      actorType: params.actorType,
      actorId: params.actorId,
      action: ArtifactActivityAction.StatusChange,
      ...buildStatusChangeSnapshots({
        before: change.before,
        after: change.after,
        provenance: params.provenance,
        undoOfCommitGroupId: params.undoOfTransactionId,
      }),
    })),
  });
}

export async function captureBatchStatusChange(params: {
  tx: TransactionClient;
  organizationId: string;
  changes: Array<{ artifactId: string; before: string; after: string }>;
  actor: ActivityActor;
  provenance?: ArtifactStatusProvenance;
  transactionId?: string;
  undoOfTransactionId?: string;
}): Promise<void> {
  const moved = params.changes.filter(
    (change) => change.before !== change.after
  );
  if (moved.length === 0) {
    return;
  }
  await recordBatchStatusChanges({
    tx: params.tx,
    organizationId: params.organizationId,
    actorType: resolveActorType(params.actor.authMethod),
    actorId: params.actor.userId,
    moved,
    provenance: params.provenance,
    transactionId: params.transactionId,
    undoOfTransactionId: params.undoOfTransactionId,
  });
}

export async function captureBatchPriorityChange(params: {
  tx: TransactionClient;
  organizationId: string;
  changes: Array<{
    artifactId: string;
    before: string | null;
    after: string | null;
  }>;
  actor: ActivityActor;
  provenance?: ArtifactStatusProvenance;
  preserveProvenanceOmission?: boolean;
  transactionId?: string;
  stage?: ArtifactActivityCaptureStage;
}): Promise<void> {
  const moved = params.changes.filter(
    (change) => change.before !== change.after
  );
  if (moved.length === 0) {
    return;
  }
  const actorType = resolveActorType(params.actor.authMethod);
  const context =
    params.provenance === undefined && !params.preserveProvenanceOmission
      ? bulkReceiptContext(params.transactionId, params.actor.authMethod)
      : receiptContext(params.provenance);
  await recordBatchEvents({
    tx: params.tx,
    organizationId: params.organizationId,
    stage: params.stage ?? ArtifactActivityCaptureStage.BatchPriority,
    field: ArtifactFieldEditField.Priority,
    userId: params.actor.userId,
    surface: context?.provenance?.surface,
    transactionId: params.transactionId ?? params.provenance?.commitGroupId,
    events: moved.map((change) => ({
      artifactId: change.artifactId,
      actorType,
      actorId: params.actor.userId,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.Priority,
        before: change.before,
        after: change.after,
        context,
      }),
    })),
  });
}

export type BatchProjectChange = {
  artifactId: string;
  before: string | null;
  after: string | null;
};

export async function captureBatchProjectChange(params: {
  tx: TransactionClient;
  organizationId: string;
  changes: BatchProjectChange[];
  actor: ActivityActor;
  provenance?: ArtifactStatusProvenance;
  preserveProvenanceOmission?: boolean;
  transactionId?: string;
}): Promise<void> {
  const moved = params.changes.filter(
    (change) => change.before !== change.after
  );
  if (moved.length === 0) {
    return;
  }
  const actorType = resolveActorType(params.actor.authMethod);
  const context =
    params.provenance === undefined && !params.preserveProvenanceOmission
      ? bulkReceiptContext(params.transactionId, params.actor.authMethod)
      : receiptContext(params.provenance);
  await recordBatchEvents({
    tx: params.tx,
    organizationId: params.organizationId,
    stage: ArtifactActivityCaptureStage.BatchProject,
    field: ArtifactFieldEditField.ProjectId,
    userId: params.actor.userId,
    surface: context?.provenance?.surface,
    transactionId: params.transactionId,
    events: moved.map((change) => ({
      artifactId: change.artifactId,
      actorType,
      actorId: params.actor.userId,
      action: ArtifactActivityAction.FieldChange,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.ProjectId,
        before: change.before,
        after: change.after,
        context,
      }),
    })),
  });
}

export async function captureArtifactCreation(params: {
  tx: TransactionClient;
  organizationId: string;
  artifactId: string;
  actor: ActivityActor;
  after: { status: string; title: string };
}): Promise<void> {
  await recordChanges({
    tx: params.tx,
    organizationId: params.organizationId,
    artifactId: params.artifactId,
    actorType: resolveActorType(params.actor.authMethod),
    actorId: params.actor.userId,
    stage: ArtifactActivityCaptureStage.Creation,
    changes: [
      {
        action: ArtifactActivityAction.Creation,
        before: null,
        after: { status: params.after.status, title: params.after.title },
      },
    ],
  });
}

export async function captureAutomatedUnblock(params: {
  tx: TransactionClient;
  organizationId: string;
  changes: Array<{ artifactId: string; before: string; after: string }>;
}): Promise<void> {
  const moved = params.changes.filter(
    (change) => change.before !== change.after
  );
  if (moved.length === 0) {
    return;
  }
  await recordBatchStatusChanges({
    tx: params.tx,
    organizationId: params.organizationId,
    actorType: ArtifactActivityActorType.System,
    actorId: null,
    moved,
  });
}

export type BulkTransactionCapture = {
  transactionId?: string;
  undoOfTransactionId?: string;
};

async function recordBatchEvents(params: {
  tx: TransactionClient;
  organizationId: string;
  stage: ArtifactActivityCaptureStage;
  field: ArtifactFieldEditField;
  userId?: string;
  surface?: ArtifactStatusEditSurface;
  events: RecordActivityEventBatchRow[];
  transactionId?: string;
  undoOfTransactionId?: string;
}): Promise<void> {
  try {
    const inserted = await artifactActivityService.recordActivityEvents(
      {
        organizationId: params.organizationId,
        transactionId: params.transactionId,
        undoOfTransactionId: params.undoOfTransactionId,
        events: params.events,
      },
      params.tx
    );
    if (inserted !== params.events.length) {
      throw new Error(
        `artifact activity receipt cardinality mismatch: expected ${params.events.length}, inserted ${inserted}`
      );
    }
  } catch (error) {
    reportArtifactActivityCaptureFailure({
      stage: params.stage,
      organizationId: params.organizationId,
      ...(params.userId === undefined ? {} : { userId: params.userId }),
      rolledBackReceiptCount: params.events.length,
      field: params.field,
      ...(params.surface === undefined ? {} : { surface: params.surface }),
      ...(params.transactionId === undefined
        ? {}
        : { commitGroupId: params.transactionId }),
      ...(params.undoOfTransactionId === undefined
        ? {}
        : { undoOfCommitGroupId: params.undoOfTransactionId }),
      error,
    });
    throw error;
  }
}

export function captureBatchTagApplied(params: {
  tx: TransactionClient;
  organizationId: string;
  tagId: string;
  taggedArtifactIds: readonly string[];
  actor: ActivityActor;
  transactionId?: string;
}): Promise<void> {
  return captureBatchTagMutation({
    ...params,
    artifactIds: params.taggedArtifactIds,
    removed: false,
  });
}

export function captureBatchTagRemoved(params: {
  tx: TransactionClient;
  organizationId: string;
  tagId: string;
  untaggedArtifactIds: readonly string[];
  actor: ActivityActor;
  transactionId?: string;
}): Promise<void> {
  return captureBatchTagMutation({
    ...params,
    artifactIds: params.untaggedArtifactIds,
    removed: true,
  });
}

async function captureBatchTagMutation(params: {
  tx: TransactionClient;
  organizationId: string;
  tagId: string;
  artifactIds: readonly string[];
  actor: ActivityActor;
  transactionId?: string;
  removed: boolean;
}): Promise<void> {
  if (params.artifactIds.length === 0) {
    return;
  }
  const actorType = resolveActorType(params.actor.authMethod);
  await recordBatchEvents({
    tx: params.tx,
    organizationId: params.organizationId,
    stage: ArtifactActivityCaptureStage.BatchTag,
    field: ArtifactFieldEditField.Tag,
    userId: params.actor.userId,
    surface: bulkReceiptContext(params.transactionId, params.actor.authMethod)
      ?.provenance?.surface,
    transactionId: params.transactionId,
    events: params.artifactIds.map((artifactId) =>
      batchTagActivityEvent({
        artifactId,
        actorId: params.actor.userId,
        actorType,
        removed: params.removed,
        tagId: params.tagId,
        context: bulkReceiptContext(
          params.transactionId,
          params.actor.authMethod
        ),
      })
    ),
  });
}

function batchTagActivityEvent(params: {
  artifactId: string;
  actorId: string;
  actorType: ArtifactActivityActorTypeValue;
  removed: boolean;
  tagId: string;
  context?: ArtifactFieldEditReceiptContext;
}): RecordActivityEventBatchRow {
  const snapshots = buildArtifactFieldEditSnapshots({
    field: ArtifactFieldEditField.Tag,
    before: params.removed ? params.tagId : null,
    after: params.removed ? null : params.tagId,
    ...(params.context === undefined ? {} : { context: params.context }),
  });
  return {
    artifactId: params.artifactId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: ArtifactActivityAction.FieldChange,
    ...(params.removed ? { before: snapshots.before } : {}),
    after: snapshots.after,
  };
}

export async function captureBatchAssigneeAssignment(params: {
  tx: TransactionClient;
  organizationId: string;
  changes: Array<{
    artifactId: string;
    before: string | null;
    after: string | null;
  }>;
  actor: ActivityActor;
  transactionId?: string;
}): Promise<void> {
  const moved = params.changes.filter(
    (change) => change.before !== change.after
  );
  if (moved.length === 0) {
    return;
  }
  const actorType = resolveActorType(params.actor.authMethod);
  await recordBatchEvents({
    tx: params.tx,
    organizationId: params.organizationId,
    stage: ArtifactActivityCaptureStage.BatchAssign,
    field: ArtifactFieldEditField.AssigneeId,
    userId: params.actor.userId,
    surface: bulkReceiptContext(params.transactionId, params.actor.authMethod)
      ?.provenance?.surface,
    transactionId: params.transactionId,
    events: moved.map((change) => ({
      artifactId: change.artifactId,
      actorType,
      actorId: params.actor.userId,
      action: ArtifactActivityAction.Assignment,
      ...buildArtifactFieldEditSnapshots({
        field: ArtifactFieldEditField.AssigneeId,
        before: change.before,
        after: change.after,
        context: bulkReceiptContext(
          params.transactionId,
          params.actor.authMethod
        ),
      }),
    })),
  });
}

function receiptContext(
  provenance: ArtifactStatusProvenance | undefined
): ArtifactFieldEditReceiptContext | undefined {
  return provenance === undefined ? undefined : { provenance };
}

function bulkReceiptContext(
  transactionId: string | undefined,
  authMethod: ActivityActor["authMethod"],
  undoOfTransactionId?: string
): ArtifactFieldEditReceiptContext | undefined {
  if (transactionId === undefined || authMethod === "api_key") {
    return;
  }
  return {
    provenance: {
      surface: ArtifactStatusEditSurface.Bulk,
      commitGroupId: transactionId,
    },
    ...(undoOfTransactionId === undefined
      ? {}
      : { undoOfCommitGroupId: undoOfTransactionId }),
  };
}
