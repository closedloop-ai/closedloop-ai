import type { DocumentWithProject } from "@repo/api/src/types/document";
import { hydrateDocumentList } from "./document-list-hydrate";
import {
  compileDocumentList,
  readDocumentListIds,
} from "./document-list-offset-read";
import type { DocumentListQueryOptions } from "./document-list-options";
import {
  resolveDocumentListSkip,
  resolveDocumentListTake,
} from "./document-list-query";

export const documentListRead = {
  findAllDocuments,
};

export async function findAllDocuments(
  options: DocumentListQueryOptions,
  now: Date = new Date()
): Promise<DocumentWithProject[]> {
  return await readRows(options, now);
}

async function readRows(
  options: DocumentListQueryOptions,
  now: Date
): Promise<DocumentWithProject[]> {
  const compiled = await compileDocumentList(options, now);
  if (!compiled.ok) {
    throw new Error(
      `document list read refused a custom-field dimension (${compiled.error})`
    );
  }
  const take = resolveDocumentListTake(options.limit);
  const ids = await readDocumentListIds(compiled.value, {
    take,
    skip: resolveDocumentListSkip(take, options.offset) ?? 0,
  });
  return await hydrateDocumentList(ids, options.organizationId, {
    withCustomFields: false,
    withDependencyCounts: false,
    withParentIds: false,
    admittedBy: compiled.value,
  });
}
