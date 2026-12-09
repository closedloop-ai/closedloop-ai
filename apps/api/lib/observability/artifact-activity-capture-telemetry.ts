import {
  type ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { captureArtifactFieldEditAnalytics } from "../artifact-field-edit-analytics";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "./fixed-window-emission-throttle";

export const ARTIFACT_ACTIVITY_CAPTURE_FAILED_EVENT =
  "artifact_activity_capture_failed";

export const ArtifactActivityCaptureStage = {
  SingleUpdate: "single_update",
  Creation: "creation",
  BatchStatus: "batch_status",
  BatchPriority: "batch_priority",
  BatchProject: "batch_project",
  BatchTag: "batch_tag",
  BatchAssign: "batch_assign",
} as const;
export type ArtifactActivityCaptureStage =
  (typeof ArtifactActivityCaptureStage)[keyof typeof ArtifactActivityCaptureStage];

export type ArtifactActivityCaptureFailure = {
  stage: ArtifactActivityCaptureStage;
  organizationId: string;
  userId?: string;
  artifactId?: string;
  rolledBackReceiptCount?: number;
  field?: ArtifactFieldEditField;
  fields?: readonly ArtifactFieldEditField[];
  surface?: ArtifactStatusEditSurface;
  commitGroupId?: string;
  undoOfCommitGroupId?: string;
  error: unknown;
};

type CaptureFailureKeyParts = {
  organizationId: string;
  stage: ArtifactActivityCaptureStage;
  field?: ArtifactFieldEditField;
  fields?: readonly ArtifactFieldEditField[];
  surface?: ArtifactStatusEditSurface;
};

const KEY_DELIMITER = "|";

function emitCaptureFailureRollup(
  parts: CaptureFailureKeyParts,
  suppressedCount: number,
  cause: EmissionRollupCause
): void {
  try {
    log.error(ARTIFACT_ACTIVITY_CAPTURE_FAILED_EVENT, {
      stage: parts.stage,
      organizationId: parts.organizationId,
      occurrences: suppressedCount,
      result: ArtifactFieldEditOutcome.RolledBack,
      rollupCause: cause,
      ...(parts.field === undefined ? {} : { field: parts.field }),
      ...(parts.fields === undefined ? {} : { fields: parts.fields }),
      ...(parts.surface === undefined ? {} : { surface: parts.surface }),
    });
  } catch {}
}

const captureFailureThrottle =
  new FixedWindowEmissionThrottle<CaptureFailureKeyParts>({
    onFlush: emitCaptureFailureRollup,
  });

export function reportArtifactActivityCaptureFailure(
  failure: ArtifactActivityCaptureFailure
): void {
  try {
    reportCaptureFailureLog(failure);
  } catch {}
  try {
    emitRolledBackAnalytics(failure);
  } catch {}
}

function reportCaptureFailureLog(
  failure: ArtifactActivityCaptureFailure
): void {
  const parts: CaptureFailureKeyParts = {
    organizationId: failure.organizationId,
    stage: failure.stage,
    ...(failure.field === undefined ? {} : { field: failure.field }),
    ...(failure.fields === undefined ? {} : { fields: failure.fields }),
    ...(failure.surface === undefined ? {} : { surface: failure.surface }),
  };
  const fieldKey = failure.field ?? failure.fields?.join(",") ?? "unknown";
  const surfaceKey = failure.surface ?? "unknown";
  const decision = captureFailureThrottle.record(
    [failure.organizationId, failure.stage, fieldKey, surfaceKey].join(
      KEY_DELIMITER
    ),
    parts,
    Date.now()
  );

  if (decision.flushedSuppressedCount > 0) {
    emitCaptureFailureRollup(
      parts,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return;
  }
  log.error(ARTIFACT_ACTIVITY_CAPTURE_FAILED_EVENT, {
    stage: failure.stage,
    organizationId: failure.organizationId,
    ...(failure.artifactId === undefined
      ? {}
      : { artifactId: failure.artifactId }),
    ...(failure.rolledBackReceiptCount === undefined
      ? {}
      : {
          count: failure.rolledBackReceiptCount,
          rolledBackReceiptCount: failure.rolledBackReceiptCount,
        }),
    ...(failure.field === undefined ? {} : { field: failure.field }),
    ...(failure.fields === undefined ? {} : { fields: failure.fields }),
    ...(failure.surface === undefined ? {} : { surface: failure.surface }),
    result: ArtifactFieldEditOutcome.RolledBack,
    error: parseError(failure.error),
    occurrences: 1,
  });
}

function emitRolledBackAnalytics(
  failure: ArtifactActivityCaptureFailure
): void {
  const fields = failure.field
    ? [failure.field]
    : [...new Set(failure.fields ?? [])];
  const artifactCount = failure.artifactId ? 1 : failure.rolledBackReceiptCount;
  for (const field of fields) {
    captureArtifactFieldEditAnalytics({
      organizationId: failure.organizationId,
      ...(failure.userId === undefined ? {} : { userId: failure.userId }),
      field,
      result: ArtifactFieldEditOutcome.RolledBack,
      ...(artifactCount === undefined ? {} : { artifactCount }),
      ...(failure.surface === undefined ? {} : { surface: failure.surface }),
      ...(failure.commitGroupId === undefined
        ? {}
        : { commitGroupId: failure.commitGroupId }),
      ...(failure.undoOfCommitGroupId === undefined
        ? {}
        : { undoOfCommitGroupId: failure.undoOfCommitGroupId }),
    });
  }
}

export function clearArtifactActivityCaptureFailureThrottle(): void {
  captureFailureThrottle.clear();
}
