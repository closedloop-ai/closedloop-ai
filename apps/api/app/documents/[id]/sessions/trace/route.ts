import type { BranchTracePageResult } from "@repo/api/src/types/branch-trace-paging";
import { branchTraceCursorQuerySchema } from "@/app/branches/branch-list-query";
import { documentSessionsService } from "@/app/documents/document-sessions-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId, uuidOrSlug } from "@/lib/identifier-utils";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<
  BranchTracePageResult,
  "/documents/[id]/sessions/trace"
>(
  async ({ user }, request, params) => {
    const { params: query, errorResponse: parseErrorResponse } =
      parseQueryParams(request, branchTraceCursorQuerySchema);
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    try {
      const { id } = await params;
      const identifier = uuidOrSlug().safeParse(id);
      if (!identifier.success) {
        return badRequestResponse(
          "Artifact id must be a UUID or a slug (e.g. PRD-42)."
        );
      }
      const documentId = await resolveDocumentId(
        identifier.data,
        user.organizationId
      );
      if (!documentId) {
        return notFoundResponse("Artifact");
      }
      const page = await documentSessionsService.readTracePage(
        user.organizationId,
        documentId,
        query,
        request.signal
      );
      return page ? successResponse(page) : notFoundResponse("Artifact");
    } catch (error) {
      return errorResponse("Failed to fetch related sessions", error);
    }
  },
  { requiredScopes: ["read"] }
);
