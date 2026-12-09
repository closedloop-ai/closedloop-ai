import { ArtifactStatusCommitResult } from "@repo/api/src/types/artifact-activity";
import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { AuditAction, AuditObjectType } from "@repo/api/src/types/audit";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { DocumentStatusTransition } from "@repo/api/src/types/document-status-mutation";
import type { TransactionClient } from "@repo/database";
import type { z } from "zod";
import {
  dispatchAuditEvents,
  userAuditActor,
} from "@/app/audit/audit-emit-service";
import { githubIssueMutationService } from "@/app/integrations/github/issue-sync/issue-mutation-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import {
  type ActivityActor,
  captureBatchStatusChange,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { captureArtifactStatusChangeAnalytics } from "@/lib/artifact-status-analytics";
import {
  withBulkTransaction,
  withUndoneBulkTransaction,
} from "@/lib/bulk-mutation-transaction";
import { resolveUniformOrigin } from "@/lib/resolve-uniform-origin";
import { blockedDependentUnblockService } from "./blocked-dependent-unblock-service";
import type { batchUpdateStatusValidator } from "./validators";

type BatchStatusEditSurface =
  | z.infer<typeof batchUpdateStatusValidator>["surface"]
  | typeof ArtifactStatusEditSurface.Board;

export type BatchStatusSideEffectInput = {
  user: { id: string; organizationId: string };
  authMethod: ActivityActor["authMethod"];
  status: ArtifactStatus;
  surface: BatchStatusEditSurface;
  transitions: DocumentStatusTransition[];
  changedIds: string[];
  transactionId: string;
  undoOfTransactionId?: string;
  reportNoChange?: boolean;
};

export async function captureBatchStatusActivity(
  tx: TransactionClient,
  input: BatchStatusSideEffectInput
): Promise<void> {
  await githubIssueMutationService.enqueueMany(
    input.user.organizationId,
    input.changedIds,
    input.user.id
  );
  return captureBatchStatusChange({
    tx,
    organizationId: input.user.organizationId,
    actor: { userId: input.user.id, authMethod: input.authMethod },
    changes: input.transitions.map((transition) => ({
      artifactId: transition.documentId,
      before: transition.before,
      after: transition.after,
    })),
    provenance: batchStatusProvenance(input),
    transactionId: input.transactionId,
    undoOfTransactionId: input.undoOfTransactionId,
  });
}

export async function emitBatchStatusSideEffects(
  input: BatchStatusSideEffectInput
): Promise<void> {
  const {
    changedIds,
    status,
    transactionId,
    transitions,
    undoOfTransactionId,
    user,
  } = input;

  if (changedIds.length) {
    scheduleGitHubIssueSync(user.organizationId);
  }
  const actor = userAuditActor(user.id);
  try {
    dispatchAuditEvents(
      transitions.map((transition) => ({
        organizationId: user.organizationId,
        actor,
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: transition.documentId,
        detail: withUndoneBulkTransaction(
          withBulkTransaction(
            { from: transition.before, to: status },
            transactionId
          ),
          undoOfTransactionId
        ),
      }))
    );
  } catch {}

  const from = resolveUniformOrigin(
    transitions.map((transition) => transition.before)
  );
  emitLegacyBatchStatusChangeAnalytics(input, from);

  if (transitions.length === 0 && input.reportNoChange === false) {
    return;
  }
  batchStatusAnalyticsContext(input).capture({
    field: ArtifactFieldEditField.Status,
    result:
      transitions.length === 0
        ? ArtifactFieldEditOutcome.NoChange
        : ArtifactFieldEditOutcome.Committed,
    ...(from === undefined ? {} : { before: from }),
    after: status,
    ...(transitions.length === 0 ? {} : { artifactCount: transitions.length }),
    ...(undoOfTransactionId === undefined
      ? {}
      : { undoOfCommitGroupId: undoOfTransactionId }),
  });

  await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
    organizationId: user.organizationId,
    changedArtifactIds: changedIds,
  });
}

function batchStatusAnalyticsContext(input: BatchStatusSideEffectInput) {
  return createArtifactFieldEditAnalyticsContext({
    organizationId: input.user.organizationId,
    userId: input.user.id,
    surface: input.surface,
    authMethod: input.authMethod,
    commitGroupId: input.transactionId,
  });
}

function batchStatusProvenance(input: BatchStatusSideEffectInput) {
  return batchStatusAnalyticsContext(input).provenance;
}

function emitLegacyBatchStatusChangeAnalytics(
  input: BatchStatusSideEffectInput,
  from: string | null | undefined
): void {
  const provenance = batchStatusProvenance(input);
  if (provenance === undefined || input.transitions.length === 0) {
    return;
  }
  try {
    captureArtifactStatusChangeAnalytics({
      organizationId: input.user.organizationId,
      userId: input.user.id,
      surface: provenance.surface,
      result: ArtifactStatusCommitResult.Committed,
      from,
      to: input.status,
      artifactCount: input.transitions.length,
    });
  } catch {}
}
