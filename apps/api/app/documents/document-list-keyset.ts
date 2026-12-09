import type { DocumentWithProject } from "@repo/api/src/types/document";
import {
  type ListPage,
  type ListPageGroups,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import type { z } from "zod";
import type { ListCompileRequest } from "@/lib/list-compiler/compile-list-query";
import {
  listGroupIdentity,
  listGroupRequest,
} from "@/lib/list-compiler/list-group-request";
import { listQueryIdentity } from "@/lib/list-compiler/list-keyset-cursor";
import {
  type ListDefinitionResult,
  type ListReadRefused,
  runListGroups,
  runListPage,
} from "@/lib/list-compiler/run-list-page";
import { resolveDocumentListCustomFields } from "./document-list-custom-field-sql";
import {
  DOCUMENT_LIST_ID,
  type DocumentListScope,
  documentListDefinition,
} from "./document-list-definition";
import { hydrateDocumentList } from "./document-list-hydrate";
import { readsOnlyIssues } from "./document-list-query";
import type { findDocumentsKeysetQueryValidator } from "./document-list-validators";

export type DocumentListKeysetQuery = z.infer<
  typeof findDocumentsKeysetQueryValidator
>;

export type DocumentListKeysetResult =
  | { ok: true; body: ListPage<DocumentWithProject> | ListPageGroups }
  | { ok: false; refused: ListReadRefused };

export async function readDocumentListKeyset(
  query: DocumentListKeysetQuery,
  scope: DocumentListScope
): Promise<DocumentListKeysetResult> {
  const expression: ListQueryExpression = query.listQuery ?? {
    version: LIST_QUERY_EXPRESSION_VERSION,
  };
  const identity = listQueryIdentity({
    listId: DOCUMENT_LIST_ID,
    scope,
    expression,
    search: query.search,
    ...listGroupIdentity(query),
  });
  const request: ListCompileRequest = {
    expression,
    search: query.search,
    limit: query.limit,
    ...listGroupRequest(query),
  };
  const buildDefinition = async (now: Date): Promise<ListDefinitionResult> => {
    const custom = await resolveDocumentListCustomFields(
      expression,
      scope.organizationId,
      {
        groupFields: [query.groupBy, query.secondaryGroupBy].filter(
          (field) => field !== undefined
        ),
        facetFields: query.cursor === undefined ? query.facetFields : undefined,
      }
    );
    if (!custom.ok) {
      return { ok: false, refused: custom.refused };
    }
    return {
      ok: true,
      definition: documentListDefinition(scope, now, custom.fields),
    };
  };
  if (query.view === ListPageView.Groups) {
    const read = await runListGroups({ identity, request, buildDefinition });
    return read.ok ? { ok: true, body: read.groups } : read;
  }
  const read = await runListPage({
    identity,
    cursor: query.cursor,
    request,
    includeAggregates: query.includeAggregates,
    buildDefinition,
    hydrate: (ids) =>
      hydrateDocumentList(ids, scope.organizationId, {
        withCustomFields: true,
        withDependencyCounts: readsOnlyIssues(query),
        withParentIds: true,
      }),
  });
  return read.ok ? { ok: true, body: read.page } : read;
}
