import type { DocumentWithProject } from "@repo/api/src/types/document";
import { uniqueRowsInServerOrder } from "@repo/app/shared/lib/paged-list-source";

export function uniqueDocumentsInServerOrder(
  pages: readonly { items: readonly DocumentWithProject[] }[]
): DocumentWithProject[] {
  return uniqueRowsInServerOrder(pages, documentId);
}

function documentId(document: DocumentWithProject): string {
  return document.id;
}
