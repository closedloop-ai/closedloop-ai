import { isIssueLifecycleSubtype } from "@closedloop-ai/loops-api/document";
import { UNKNOWN_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import {
  type ArtifactStatusCapability,
  ArtifactStatusReadOnlyReason,
} from "@repo/api/src/types/artifact-status-contract";
import type {
  ArtifactStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import {
  IssueStatus,
  statusOptionsForSubtype,
} from "@repo/api/src/types/document";
import type {
  DocumentStatusMutationCapability,
  DocumentStatusMutationOperation,
} from "@repo/api/src/types/document-status-mutation";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "./artifact-row-adapter";

export function documentArtifactStatusCapability({
  documentType,
  operation,
  rawStatus,
  statusMutation,
}: Readonly<{
  documentType: DocumentType;
  operation: DocumentStatusMutationOperation;
  rawStatus: string | null | undefined;
  statusMutation?: DocumentStatusMutationCapability;
}>): ArtifactStatusCapability {
  const facet = documentStatusFacet(documentType, rawStatus);
  if (rawStatus == null || facet.normalized === UNKNOWN_ARTIFACT_STATUS) {
    return {
      editable: false,
      reason: ArtifactStatusReadOnlyReason.UnrecognizedStatus,
    };
  }

  if (statusMutation?.permissions?.[operation] === false) {
    return {
      editable: false,
      reason: ArtifactStatusReadOnlyReason.NotPermitted,
    };
  }

  const allowedTargets =
    statusMutation?.allowedStatuses ?? statusOptionsForSubtype(documentType);
  return { editable: true, allowedTargets: allowedTargets as ArtifactStatus[] };
}

/** ISS-14491: completion follows the Issue lifecycle and the current write capability. */
export function canMarkIssueComplete(
  row: DocumentRowData,
  operation: DocumentStatusMutationOperation
): boolean {
  if (!isIssueLifecycleSubtype(row.type) || row.status === IssueStatus.Done) {
    return false;
  }
  const capability = documentArtifactStatusCapability({
    documentType: row.type,
    operation,
    rawStatus: documentRowStatusEvidence(row),
    statusMutation: row.statusMutation,
  });
  return (
    capability.editable && capability.allowedTargets.includes(IssueStatus.Done)
  );
}
