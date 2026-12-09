import type { DocumentListPage } from "@repo/api/src/types/document";
import type { DocumentListQueryOptions } from "@/app/documents/document-list-options";
import { documentListService } from "@/app/documents/document-list-service";

export async function readDocumentListPage(
  options: DocumentListQueryOptions
): Promise<DocumentListPage> {
  const page = await documentListService.findPageWithCustomFields(options);
  if (!page.ok) {
    throw new Error(`document list refused: ${page.error}`);
  }
  return page.value;
}
