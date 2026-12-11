"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  ArtifactStatus,
  DocumentDetail,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import type { useDocumentMetadata } from "@repo/app/documents/hooks/use-document-metadata";
import { useUpdateDocument } from "@repo/app/documents/hooks/use-documents";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  documentStatusFacet,
  documentStatusView,
} from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import {
  formatUtcDateForInput,
  parseDateUtc,
} from "@repo/app/shared/lib/date-utils";
import { DUE_DATE_LABEL } from "@repo/app/shared/lib/due-date-label";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { InlineScalarCell } from "@repo/design-system/components/ui/inline-scalar-cell";
import { useCallback, useEffect, useRef } from "react";

export type DocumentShellDetailsMetadata = Pick<
  ReturnType<typeof useDocumentMetadata>,
  | "assignee"
  | "handleAssigneeChange"
  | "handlePriorityChange"
  | "handleStatusChange"
  | "isUpdating"
  | "priority"
  | "status"
  | "statusMutation"
  | "teamMembers"
>;

export function DocumentStatusValue({
  document,
  editable,
  metadata,
}: Readonly<{
  document: DocumentDetail;
  editable: boolean;
  metadata: DocumentShellDetailsMetadata;
}>) {
  const view = documentStatusView(document.id, document.type, metadata.status);
  if (!editable) {
    return (
      <UniversalArtifactStatus
        variant={ArtifactStatusVariant.DetailField}
        view={view}
      />
    );
  }
  return (
    <UniversalArtifactStatus
      ariaLabel={`Status: ${artifactStatusLabel(
        documentStatusFacet(document.type, metadata.status)
      )}`}
      capability={documentArtifactStatusCapability({
        documentType: document.type,
        operation: DocumentStatusMutationOperation.Single,
        rawStatus: metadata.status,
        statusMutation: metadata.statusMutation,
      })}
      onCommit={(commit) =>
        metadata.handleStatusChange(commit.to as ArtifactStatus)
      }
      surface={ArtifactStatusEditSurface.Detail}
      variant={ArtifactStatusVariant.Editor}
      view={view}
    />
  );
}

export function DocumentPriorityValue({
  editable,
  metadata,
}: Readonly<{
  editable: boolean;
  metadata: DocumentShellDetailsMetadata;
}>) {
  return (
    <ArtifactPriorityEditor
      mutationActivity={metadata.isUpdating}
      onSelect={metadata.handlePriorityChange}
      priority={metadata.priority}
      readOnly={!editable}
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact]}
      variant={ArtifactPriorityVariant.DetailField}
    />
  );
}

export function DocumentDueDateValue({
  document,
  editable,
}: Readonly<{ document: DocumentDetail; editable: boolean }>) {
  const updateDocument = useUpdateDocument();
  const ownsFeedbackRef = useRef(editable);
  ownsFeedbackRef.current = editable;
  useEffect(() => {
    ownsFeedbackRef.current = editable;
    return () => {
      ownsFeedbackRef.current = false;
    };
  }, [editable]);
  const recoverableErrorOwner = useCallback(() => ownsFeedbackRef.current, []);
  return (
    <InlineScalarCell
      label={DUE_DATE_LABEL}
      onCommit={(next) =>
        updateDocument.mutateAsync({
          id: document.id,
          dueDate: next ? parseDateUtc(next) : null,
          surface: ArtifactStatusEditSurface.Detail,
          recoverableErrorOwner,
        })
      }
      readOnly={!editable}
      retainRejectedDraft
      saveErrorMessage={INLINE_EDIT_SAVE_ERROR_MESSAGE}
      type="date"
      value={document.dueDate ? formatUtcDateForInput(document.dueDate) : ""}
    />
  );
}
