"use client";

import type { ReactNode } from "react";

type DocumentEditorDetailsProps = {
  children: ReactNode;
};

export function DocumentEditorDetails({
  children,
}: Readonly<DocumentEditorDetailsProps>) {
  return (
    <div className="space-y-6" data-testid={DOCUMENT_EDITOR_DETAILS_TEST_ID}>
      {children}
    </div>
  );
}

export const DOCUMENT_EDITOR_DETAILS_TEST_ID = "document-editor-details";
