"use client";

import { VersionedDocumentEditorContainer } from "@repo/app/documents/components/versioned-document-editor-container";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";
import { reportNextjsError } from "@/lib/datadog-rum/report-error";
import { DocumentEditor } from "./document-editor";

type DocumentEditorContainerProps = {
  slug: string;
};

export function DocumentEditorContainer({
  slug,
}: Readonly<DocumentEditorContainerProps>) {
  return (
    <VersionedDocumentEditorContainer
      editor={DocumentEditor}
      reportException={reportDocumentDetailException}
      slug={slug}
    />
  );
}

function reportDocumentDetailException(error: Error): void {
  reportNextjsError(error, { source: RumErrorSource.NextjsErrorBoundary });
}
