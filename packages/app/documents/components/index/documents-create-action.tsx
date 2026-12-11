"use client";

import { DocumentStatus } from "@repo/api/src/types/document";
import {
  GenericArtifactKind,
  genericArtifactStatusFromRaw,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { HeaderPrimaryAction } from "@repo/app/shared/components/header-primary-action";
import { createContext, type ReactNode, useContext, useState } from "react";
import { DocumentCreationDialog } from "./document-creation-dialog";

function useDocumentsCreateFlow() {
  const [open, setOpen] = useState(false);
  const [initialStatus, setInitialStatus] = useState<DocumentStatus>(
    DocumentStatus.Draft
  );

  return {
    onRequestCreate: (status?: GenericArtifact["status"]) => {
      setInitialStatus(
        Object.values(DocumentStatus).find(
          (raw) =>
            genericArtifactStatusFromRaw(GenericArtifactKind.Document, raw) ===
            status
        ) ?? DocumentStatus.Draft
      );
      setOpen(true);
    },
    dialog: (
      <DocumentCreationDialog
        initialStatus={initialStatus}
        key={initialStatus}
        onOpenChange={setOpen}
        open={open}
      />
    ),
  };
}

const DocumentsCreateContext = createContext<
  ((status?: GenericArtifact["status"]) => void) | null
>(null);

export function DocumentsCreateProvider({ children }: { children: ReactNode }) {
  const { onRequestCreate, dialog } = useDocumentsCreateFlow();
  return (
    <DocumentsCreateContext.Provider value={onRequestCreate}>
      {children}
      {dialog}
    </DocumentsCreateContext.Provider>
  );
}

export function useDocumentsCreateAction() {
  return useContext(DocumentsCreateContext);
}

export function DocumentsCreateAction({
  label = "New Document",
}: {
  label?: string;
} = {}) {
  const onRequestCreate = useDocumentsCreateAction();
  if (onRequestCreate) {
    return (
      <DocumentsCreateButton label={label} onRequestCreate={onRequestCreate} />
    );
  }
  return <StandaloneDocumentsCreateAction label={label} />;
}

function StandaloneDocumentsCreateAction({ label }: { label: string }) {
  const { onRequestCreate, dialog } = useDocumentsCreateFlow();
  return (
    <>
      <DocumentsCreateButton label={label} onRequestCreate={onRequestCreate} />
      {dialog}
    </>
  );
}

function DocumentsCreateButton({
  onRequestCreate,
  label,
}: {
  label: string;
  onRequestCreate: () => void;
}) {
  return (
    <HeaderPrimaryAction label={label} onClick={() => onRequestCreate()} />
  );
}
