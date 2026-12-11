"use client";

import {
  DOCUMENT_STATUS_OPTIONS,
  DocumentStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import { useCreationOwner } from "@repo/app/artifacts/components/creation-owner-field";
import {
  type NewDocumentCreateFailure,
  useNewDocumentCreate,
} from "@repo/app/documents/hooks/use-new-document-create";
import {
  ArtifactCreationDialog,
  SUPPRESS_CREATION_ERROR_TOAST,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-dialog";
import { creationStatusField } from "@repo/app/shared/components/artifact-creation/creation-status-field";
import { useState } from "react";

const DocumentCreationFieldId = {
  Owner: "owner",
  Status: "status",
} as const;

export type DocumentCreationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialStatus?: DocumentStatus;
};

export function DocumentCreationDialog({
  initialStatus = DocumentStatus.Draft,
  onOpenChange,
  open,
}: Readonly<DocumentCreationDialogProps>) {
  const { create, isSaving } = useNewDocumentCreate(
    SUPPRESS_CREATION_ERROR_TOAST,
    initialStatus
  );
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<DocumentStatus>(initialStatus);
  const owner = useCreationOwner({ id: DocumentCreationFieldId.Owner, open });
  const [createMore, setCreateMore] = useState(false);
  const [dirtyResetVersion, setDirtyResetVersion] = useState(0);
  const [failure, setFailure] = useState<NewDocumentCreateFailure | null>(null);

  const reset = () => {
    setTitle("");
    setBody("");
    setStatus(initialStatus);
    owner.reset();
    setCreateMore(false);
    setFailure(null);
  };

  const submit = () => {
    setFailure(null);
    create(
      title.trim(),
      {
        onCreated: () => {
          if (createMore) {
            setTitle("");
            setBody("");
            setDirtyResetVersion((version) => version + 1);
            return;
          }
          reset();
          onOpenChange(false);
        },
        onFailure: setFailure,
      },
      {
        assigneeId: owner.ownerId,
        content: body,
        navigate: !createMore,
        status,
      }
    );
  };

  return (
    <ArtifactCreationDialog
      body={body}
      confirmDiscard
      createMore={{ checked: createMore, onCheckedChange: setCreateMore }}
      dirtyValues={{
        [DocumentCreationFieldId.Status]: status,
        [DocumentCreationFieldId.Owner]: owner.selectionKey,
      }}
      failure={failure}
      onBodyChange={setBody}
      onOpenChange={onOpenChange}
      onReset={reset}
      onSubmit={submit}
      onTitleChange={setTitle}
      open={open}
      resetDirtyBaselineVersion={dirtyResetVersion}
      schema={{
        description: "Create a new org-level document. No project is required.",
        fields: [
          creationStatusField({
            documentType: DocumentType.Doc,
            id: DocumentCreationFieldId.Status,
            onChange: setStatus,
            options: DOCUMENT_STATUS_OPTIONS,
            status,
          }),
          owner.field,
        ],
        noun: "document",
      }}
      submitting={isSaving}
      title={title}
      values={{}}
    />
  );
}
