import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpression } from "@repo/api/src/types/list-query-expression-schema";
import { z } from "zod";
import { withResolvedDateWindow } from "@/app/documents/document-list-query";
import { readDocumentListQueryParams } from "@/app/documents/document-list-repeated-params";
import { documentSummaryQueryValidator } from "@/app/documents/document-list-validators";
import { documentSummaryService } from "@/app/documents/document-summary-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveProjectId } from "@/lib/identifier-utils";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<DocumentListSummary, "/documents/summary">(
  async ({ user }, request) => {
    try {
      return await summaryResponse(
        request.nextUrl.searchParams,
        user.organizationId,
        user.id
      );
    } catch (error) {
      return errorResponse("Failed to summarize documents", error);
    }
  }
);

const SUMMARY_REPEATED_PARAMS = ["artifactIds", "assigneeIds"] as const;

export const POST = withAnyAuth<DocumentListSummary, "/documents/summary">(
  async ({ user }, request) => {
    try {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        SUMMARY_POST_BODY_SCHEMA
      );
      if (parseError) {
        return parseError;
      }
      return await summaryResponse(
        new URLSearchParams(body.query),
        user.organizationId,
        user.id
      );
    } catch (error) {
      return errorResponse("Failed to summarize documents", error);
    }
  }
);

async function summaryResponse(
  searchParams: URLSearchParams,
  organizationId: string,
  userId: string
) {
  const queryParams = readDocumentListQueryParams(
    searchParams,
    SUMMARY_REPEATED_PARAMS
  );
  const expressions = searchParams.getAll(LIST_QUERY_EXPRESSION_PARAM);
  if (expressions.length > 1) {
    return badRequestResponse(LIST_QUERY_EXPRESSION_PARAM);
  }
  if (expressions.length === 1) {
    const parsed = parseListQueryExpression(expressions[0] ?? "");
    if (!parsed.ok) {
      return badRequestResponse(parsed.refused.code);
    }
    queryParams[LIST_QUERY_EXPRESSION_PARAM] = parsed.expression;
  }
  const parseResult = documentSummaryQueryValidator.safeParse(queryParams);
  if (!parseResult.success) {
    return badRequestResponse(
      `Invalid query parameters: ${parseResult.error.message}`
    );
  }
  const { projectId, ...restQuery } = parseResult.data;
  let resolvedProjectId: string | undefined;
  if (projectId) {
    const pId = await resolveProjectId(projectId, organizationId);
    if (!pId) {
      return notFoundResponse("Project");
    }
    resolvedProjectId = pId;
  }
  const summary = await documentSummaryService.summarizeScope(
    {
      ...withResolvedDateWindow(restQuery),
      projectId: resolvedProjectId,
      organizationId,
    },
    userId
  );
  return summary.ok
    ? successResponse(summary.value)
    : badRequestResponse(summary.error);
}

const SUMMARY_POST_BODY_SCHEMA = z
  .object({
    query: z
      .string()
      .min(1)
      .max(64 * 1024),
  })
  .strict();
