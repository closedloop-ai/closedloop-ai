"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";

type DocumentEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function DocumentEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<DocumentEditorProps>) {
  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="Document"
      document={document}
      emptyContentPlaceholder="Start writing..."
      focusBodyWhenEmpty
      onVersionChange={onVersionChange}
    />
  );
}
