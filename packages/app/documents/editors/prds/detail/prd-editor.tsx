"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";

type PRDEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function PRDEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<PRDEditorProps>) {
  const prd = document;

  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="PRD"
      document={prd}
      onVersionChange={onVersionChange}
    />
  );
}
