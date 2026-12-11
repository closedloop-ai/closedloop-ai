import type {
  DocumentWithProject,
  FindDocumentsOptions,
} from "@repo/api/src/types/document";
import {
  type ListPage,
  type ListPageGroups,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListQueryExpression,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import {
  listPageGroupsSchema,
  listPageSchema,
} from "@repo/app/shared/lib/list-page-response-schema";
import { buildDocumentListSearchParams } from "./document-list-search-params";

export type DocumentsKeysetScope = Pick<
  FindDocumentsOptions,
  | "type"
  | "types"
  | "projectId"
  | "assigneeId"
  | "createdById"
  | "unassignedProject"
  | "recencyDays"
  | "includeArchivedProjects"
  | "hideCompletedItems"
>;

export type DocumentsKeysetRequest = {
  scope: DocumentsKeysetScope;
  expression: ListQueryExpression;
  limit: number;
  cursor?: string;
  view?: ListPageView;
  groupBy?: string;
  groupKey?: string;
  secondaryGroupBy?: string;
  secondaryGroupKey?: string;
  facetFields?: readonly string[];
  includeAggregates?: false;
};

export function documentsKeysetSearchParams(
  request: DocumentsKeysetRequest
): string {
  const params = new URLSearchParams(
    buildDocumentListSearchParams(request.scope)
  );
  params.set("pageMode", ListPageMode.Keyset);
  params.set(
    LIST_QUERY_EXPRESSION_PARAM,
    serializeListQueryExpression(request.expression)
  );
  params.set("limit", String(request.limit));
  if (request.cursor !== undefined) {
    params.set("cursor", request.cursor);
  }
  if (request.view !== undefined) {
    params.set("view", request.view);
  }
  if (request.groupBy !== undefined) {
    params.set("groupBy", request.groupBy);
  }
  if (request.groupKey !== undefined) {
    params.set("groupKey", request.groupKey);
  }
  if (request.secondaryGroupBy !== undefined) {
    params.set("secondaryGroupBy", request.secondaryGroupBy);
  }
  if (request.secondaryGroupKey !== undefined) {
    params.set("secondaryGroupKey", request.secondaryGroupKey);
  }
  for (const field of request.facetFields ?? []) {
    params.append("facetFields", field);
  }
  if (request.includeAggregates === false) {
    params.set("includeAggregates", "false");
  }
  return params.toString();
}

export async function readDocumentsKeysetPage(
  client: Pick<ApiClient, "get">,
  request: DocumentsKeysetRequest
): Promise<ListPage<DocumentWithProject>> {
  const response = await client.get<unknown>(
    `/documents?${documentsKeysetSearchParams(request)}`
  );
  const parsed = listPageSchema.parse(response);
  if (parsed.hasMore && !parsed.nextCursor) {
    throw new Error("Documents keyset page has more rows but no cursor");
  }
  return { ...parsed, items: parsed.items as DocumentWithProject[] };
}

export async function readDocumentsKeysetGroups(
  client: Pick<ApiClient, "get">,
  request: DocumentsKeysetRequest
): Promise<ListPageGroups> {
  const response = await client.get<unknown>(
    `/documents?${documentsKeysetSearchParams({
      ...request,
      view: ListPageView.Groups,
    })}`
  );
  return listPageGroupsSchema.parse(response);
}
