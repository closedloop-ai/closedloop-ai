"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";

type PlanEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function PlanEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<PlanEditorProps>) {
  const plan = document;

  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="Implementation Plan"
      document={plan}
      onVersionChange={onVersionChange}
    />
  );
}
