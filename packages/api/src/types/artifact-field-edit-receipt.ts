import type {
  ArtifactStatusEditSurface,
  ArtifactStatusProvenance,
} from "./artifact-status-contract.js";
import type { JsonValue } from "./common.js";

export const ArtifactFieldEditField = {
  Status: "status",
  AssigneeId: "assigneeId",
  ApproverId: "approverId",
  Priority: "priority",
  Title: "title",
  DueDate: "dueDate",
  ProjectId: "projectId",
  Tag: "tag",
  Name: "name",
  CustomField: "customField",
} as const;
export type ArtifactFieldEditField =
  (typeof ArtifactFieldEditField)[keyof typeof ArtifactFieldEditField];

export const ArtifactFieldEditValueClassification = {
  Absent: "absent",
  Enumerated: "enumerated",
  Reference: "reference",
  Date: "date",
  Content: "content",
} as const;
export type ArtifactFieldEditValueClassification =
  (typeof ArtifactFieldEditValueClassification)[keyof typeof ArtifactFieldEditValueClassification];

export const ArtifactFieldEditReceiptResult = {
  Committed: "committed",
} as const;
export type ArtifactFieldEditReceiptResult =
  (typeof ArtifactFieldEditReceiptResult)[keyof typeof ArtifactFieldEditReceiptResult];

export const ArtifactFieldEditOutcome = {
  Committed: ArtifactFieldEditReceiptResult.Committed,
  NoChange: "no_change",
  ValidationFailed: "validation_failed",
  Conflict: "conflict",
  RolledBack: "rolled_back",
} as const;
export type ArtifactFieldEditOutcome =
  (typeof ArtifactFieldEditOutcome)[keyof typeof ArtifactFieldEditOutcome];

export type ArtifactFieldEditReceiptContext = Readonly<{
  provenance?: ArtifactStatusProvenance;
  undoOfCommitGroupId?: string;
}>;

export type ArtifactFieldEditSnapshot = Readonly<{
  field: ArtifactFieldEditField;
  value: JsonValue;
  valueClassification: ArtifactFieldEditValueClassification;
  valueOmitted?: true;
  surface?: ArtifactStatusEditSurface;
  result?: ArtifactFieldEditReceiptResult;
  commitGroupId?: string;
  undoOfCommitGroupId?: string;
}>;

export function buildArtifactFieldEditSnapshots(params: {
  field: ArtifactFieldEditField;
  before: JsonValue;
  after: JsonValue;
  context?: ArtifactFieldEditReceiptContext;
}): { before: ArtifactFieldEditSnapshot; after: ArtifactFieldEditSnapshot } {
  const before = buildValueSnapshot(params.field, params.before);
  const afterValue = buildValueSnapshot(params.field, params.after);
  const provenance = params.context?.provenance;
  const commitGroupId = provenance?.commitGroupId;
  const undoOfCommitGroupId =
    commitGroupId === undefined
      ? undefined
      : params.context?.undoOfCommitGroupId;

  return {
    before,
    after: {
      ...afterValue,
      ...(provenance === undefined ? {} : { surface: provenance.surface }),
      result: ArtifactFieldEditReceiptResult.Committed,
      ...(commitGroupId === undefined ? {} : { commitGroupId }),
      ...(undoOfCommitGroupId === undefined ? {} : { undoOfCommitGroupId }),
    },
  };
}

export function classifyArtifactFieldEditValue(
  field: ArtifactFieldEditField,
  value: JsonValue
): ArtifactFieldEditValueClassification {
  if (value === null) {
    return ArtifactFieldEditValueClassification.Absent;
  }
  return FIELD_VALUE_CLASSIFICATION[field];
}

function buildValueSnapshot(
  field: ArtifactFieldEditField,
  value: JsonValue
): ArtifactFieldEditSnapshot {
  const valueClassification = classifyArtifactFieldEditValue(field, value);
  const omitValue =
    field === ArtifactFieldEditField.CustomField &&
    valueClassification === ArtifactFieldEditValueClassification.Content;

  return {
    field,
    value: omitValue ? null : value,
    valueClassification,
    ...(omitValue ? { valueOmitted: true as const } : {}),
  };
}

const FIELD_VALUE_CLASSIFICATION = {
  [ArtifactFieldEditField.Status]:
    ArtifactFieldEditValueClassification.Enumerated,
  [ArtifactFieldEditField.AssigneeId]:
    ArtifactFieldEditValueClassification.Reference,
  [ArtifactFieldEditField.ApproverId]:
    ArtifactFieldEditValueClassification.Reference,
  [ArtifactFieldEditField.Priority]:
    ArtifactFieldEditValueClassification.Enumerated,
  [ArtifactFieldEditField.Title]: ArtifactFieldEditValueClassification.Content,
  [ArtifactFieldEditField.DueDate]: ArtifactFieldEditValueClassification.Date,
  [ArtifactFieldEditField.ProjectId]:
    ArtifactFieldEditValueClassification.Reference,
  [ArtifactFieldEditField.Tag]: ArtifactFieldEditValueClassification.Reference,
  [ArtifactFieldEditField.Name]: ArtifactFieldEditValueClassification.Content,
  [ArtifactFieldEditField.CustomField]:
    ArtifactFieldEditValueClassification.Content,
} as const satisfies Readonly<
  Record<ArtifactFieldEditField, ArtifactFieldEditValueClassification>
>;
