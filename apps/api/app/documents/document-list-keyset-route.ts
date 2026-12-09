import { DOCUMENT_LIST_FACET_FIELDS_PARAM } from "@repo/api/src/types/document-list-query-capabilities";
import type { DocumentStatusMutationPermissions } from "@repo/api/src/types/document-status-mutation";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { readDocumentListQueryParams } from "@/app/documents/document-list-repeated-params";
import { withViewerCanPlace } from "@/app/documents/document-list-viewer-placement";
import { resolveProjectId } from "@/lib/identifier-utils";
import { listQueryRefusalMetadata } from "@/lib/list-query-param";
import {
  badRequestResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { readDocumentListKeyset } from "./document-list-keyset";
import { findDocumentsKeysetQueryValidator } from "./document-list-validators";
import { withListStatusMutationPermissions } from "./document-status-mutation-capability";

export const DOCUMENT_LIST_PAGE_MODE_PARAM = "pageMode";

export async function respondDocumentListKeyset(
  user: { id: string; organizationId: string },
  searchParams: URLSearchParams,
  statusPermissions: DocumentStatusMutationPermissions,
  readViewerCanPlace: () => Promise<boolean | undefined>
) {
  const params = readDocumentListQueryParams(searchParams, [
    DOCUMENT_LIST_FACET_FIELDS_PARAM,
  ]);
  const expressions = searchParams.getAll(LIST_QUERY_EXPRESSION_PARAM);
  if (expressions.length > 1) {
    params[LIST_QUERY_EXPRESSION_PARAM] = expressions;
  }
  const parsed = findDocumentsKeysetQueryValidator.safeParse(params);
  if (!parsed.success) {
    return badRequestResponse(
      `Invalid query parameters: ${parsed.error.message}`,
      listQueryRefusalMetadata(parsed.error.issues)
    );
  }
  const { projectId, ...query } = parsed.data;
  let resolvedProjectId: string | undefined;
  if (projectId) {
    const id = await resolveProjectId(projectId, user.organizationId);
    if (!id) {
      return notFoundResponse("Project");
    }
    resolvedProjectId = id;
  }
  const result = await readDocumentListKeyset(query, {
    organizationId: user.organizationId,
    viewerUserId: user.id,
    type: query.type,
    types: query.types,
    projectId: resolvedProjectId,
    unassignedProject: query.unassignedProject,
    assigneeId: query.assigneeId,
    createdById: query.createdById,
    recencyDays: query.recencyDays,
    includeArchivedProjects: query.includeArchivedProjects,
    hideCompletedItems: query.hideCompletedItems,
  });
  if (!result.ok) {
    return badRequestResponse(`list page refused (${result.refused.code})`, {
      code: result.refused.code,
      details: result.refused.details,
    });
  }
  if (!("items" in result.body)) {
    return successResponse(result.body);
  }
  const page = withListStatusMutationPermissions(
    result.body,
    statusPermissions
  );
  return successResponse({
    ...page,
    items: await withViewerCanPlace(page.items, readViewerCanPlace),
  });
}
