import { z } from "zod";
import {
  ArtifactFieldEditField,
  ArtifactFieldEditReceiptResult,
  type ArtifactFieldEditValueClassification,
  buildArtifactFieldEditSnapshots,
} from "./artifact-field-edit-receipt.ts";
import type {
  ArtifactStatusEditSurface,
  ArtifactStatusProvenance,
} from "./artifact-status-contract.js";
import type { BranchActivityEvidenceCompleteness } from "./branch-activity.js";
import type { JsonValue } from "./common.js";
import type {
  MonitoredActivityTarget,
  MonitoredHoldExpiryCause,
  MonitoredTargetDisposition,
} from "./monitored-activity-target.js";
import type { MonitoredSessionActivityEventKind } from "./session-monitored-activity.js";

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
);

export const ArtifactActivityActorType = {
  User: "user",
  Agent: "agent",
  System: "system",
} as const;
export type ArtifactActivityActorType =
  (typeof ArtifactActivityActorType)[keyof typeof ArtifactActivityActorType];

export const ArtifactActivityAction = {
  StatusChange: "status_change",
  FieldChange: "field_change",
  Assignment: "assignment",
  Creation: "creation",
  MonitoredActivityRetained: "monitored_activity_retained",
} as const;
export type ArtifactActivityAction =
  (typeof ArtifactActivityAction)[keyof typeof ArtifactActivityAction];

export type ArtifactActivityEvent = {
  id: string;
  organizationId: string;
  artifactId: string;
  actorType: ArtifactActivityActorType;
  actorId: string | null;
  action: ArtifactActivityAction;
  before: JsonValue | null;
  after: JsonValue | null;
  createdAt: Date;
};

export const ARTIFACT_ACTIVITY_LIST_MAX_LIMIT = 100;

export const ARTIFACT_ACTIVITY_LIST_DEFAULT_LIMIT = 50;

const actorTypeSchema = z.enum([
  ArtifactActivityActorType.User,
  ArtifactActivityActorType.Agent,
  ArtifactActivityActorType.System,
]);

const actionSchema = z.enum([
  ArtifactActivityAction.StatusChange,
  ArtifactActivityAction.FieldChange,
  ArtifactActivityAction.Assignment,
  ArtifactActivityAction.Creation,
  ArtifactActivityAction.MonitoredActivityRetained,
]);

export const recordActivityEventInputSchema = z
  .object({
    action: actionSchema,
    actorId: z.string().min(1).nullish(),
    actorType: actorTypeSchema,
    after: jsonValueSchema.optional(),
    artifactId: z.string().min(1),
    before: jsonValueSchema.optional(),
    organizationId: z.string().min(1),
    transactionId: z.uuid().optional(),
    undoOfTransactionId: z.uuid().optional(),
  })
  .superRefine((input, context) => {
    if (
      input.undoOfTransactionId !== undefined &&
      input.transactionId === undefined
    ) {
      context.addIssue({
        code: "custom",
        message: "undoOfTransactionId requires transactionId",
        path: ["undoOfTransactionId"],
      });
    }
  });
export type RecordActivityEventInput = z.infer<
  typeof recordActivityEventInputSchema
>;

export const listActivityEventsInputSchema = z.object({
  organizationId: z.string().min(1),
  artifactId: z.string().min(1),
  cursor: z.string().min(1).nullish(),
  limit: z.number().int().positive().optional(),
});
export type ListActivityEventsInput = z.infer<
  typeof listActivityEventsInputSchema
>;

export type ListActivityEventsResult = {
  items: ArtifactActivityEvent[];
  nextCursor: string | null;
};

export const recordActivityEventBatchRowSchema = z.object({
  artifactId: z.string().min(1),
  actorType: actorTypeSchema,
  actorId: z.string().min(1).nullish(),
  action: actionSchema,
  before: jsonValueSchema.optional(),
  after: jsonValueSchema.optional(),
});
export type RecordActivityEventBatchRow = z.infer<
  typeof recordActivityEventBatchRowSchema
>;

export const recordActivityEventsInputSchema = z
  .object({
    organizationId: z.string().min(1),
    events: z.array(recordActivityEventBatchRowSchema),
    transactionId: z.string().min(1).optional(),
    undoOfTransactionId: z.uuid().optional(),
  })
  .superRefine((input, context) => {
    if (
      input.undoOfTransactionId !== undefined &&
      input.transactionId === undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["undoOfTransactionId"],
        message:
          "undoOfTransactionId requires transactionId: a row naming what it reversed without naming itself cannot be joined from the other side.",
      });
    }
  });
export type RecordActivityEventsInput = z.infer<
  typeof recordActivityEventsInputSchema
>;

export const ArtifactStatusCommitResult = ArtifactFieldEditReceiptResult;
export type ArtifactStatusCommitResult =
  (typeof ArtifactStatusCommitResult)[keyof typeof ArtifactStatusCommitResult];

export type ArtifactStatusBeforeSnapshot = Readonly<{
  field: typeof ARTIFACT_STATUS_SNAPSHOT_FIELD;
  value: string | null;
  valueClassification: ArtifactFieldEditValueClassification;
}>;

export type ArtifactStatusReceiptSnapshot = Readonly<{
  field: typeof ARTIFACT_STATUS_SNAPSHOT_FIELD;
  value: string;
  surface: ArtifactStatusEditSurface;
  result: ArtifactStatusCommitResult;
  valueClassification: ArtifactFieldEditValueClassification;
  commitGroupId?: string;
  undoOfCommitGroupId?: string;
}>;

export function buildStatusChangeSnapshots(params: {
  before: string;
  after: string;
  provenance?: ArtifactStatusProvenance;
  undoOfCommitGroupId?: string;
}): {
  before: JsonValue;
  after: JsonValue;
} {
  const { provenance } = params;
  if (provenance === undefined) {
    return { before: params.before, after: params.after };
  }
  return buildArtifactFieldEditSnapshots({
    field: ArtifactFieldEditField.Status,
    before: params.before,
    after: params.after,
    context: {
      provenance,
      ...(params.undoOfCommitGroupId === undefined
        ? {}
        : { undoOfCommitGroupId: params.undoOfCommitGroupId }),
    },
  });
}

export type MonitoredActivityRetainedSnapshot = MonitoredActivityTarget & {
  url?: string;
  eventKind: MonitoredSessionActivityEventKind;
  occurredAt: string;
  completeness: BranchActivityEvidenceCompleteness;
  disposition: MonitoredTargetDisposition;
  holdExpiryCause?: MonitoredHoldExpiryCause;
};

export const ARTIFACT_STATUS_SNAPSHOT_FIELD = ArtifactFieldEditField.Status;

export const SessionMetadataActivityField = {
  Name: ArtifactFieldEditField.Name,
  Priority: ArtifactFieldEditField.Priority,
  ProjectId: ArtifactFieldEditField.ProjectId,
  AssigneeId: ArtifactFieldEditField.AssigneeId,
  OwnerUserId: "ownerUserId",
  Tag: ArtifactFieldEditField.Tag,
} as const;
export type SessionMetadataActivityField =
  (typeof SessionMetadataActivityField)[keyof typeof SessionMetadataActivityField];

export function artifactFieldEditFieldForSessionMetadata(
  field: SessionMetadataActivityField
): ArtifactFieldEditField {
  return field === SessionMetadataActivityField.OwnerUserId
    ? ArtifactFieldEditField.AssigneeId
    : field;
}
