"use client";

import { useDocument } from "../../documents/hooks/use-documents";

export function useDocumentSlug(documentId: string): string | null {
  return useDocument(documentId).data?.slug ?? null;
}
