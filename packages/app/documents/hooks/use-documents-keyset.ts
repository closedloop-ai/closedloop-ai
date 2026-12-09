"use client";

import { ListPageView } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_MAX_CLAUSES } from "@repo/api/src/types/list-query-expression";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  usePagedListIdentity,
  usePagedListPages,
} from "@repo/app/shared/hooks/use-paged-list-source";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  type DocumentsKeysetRequest,
  readDocumentsKeysetGroups,
  readDocumentsKeysetPage,
} from "../lib/documents-keyset-read";
import { documentKeys } from "./document-keys";

type KeysetBaseRequest = Omit<DocumentsKeysetRequest, "cursor">;

export function useDocumentsKeysetPages(
  request: KeysetBaseRequest,
  enabled: boolean
) {
  const client = useApiClient();
  return usePagedListPages({
    queryScope: [...documentKeys.lists(), "keyset"],
    request,
    pageSize: request.limit,
    readPage: (cursor, limit) =>
      readDocumentsKeysetPage(client, {
        ...request,
        limit: limit ?? request.limit,
        ...(cursor === null ? {} : { cursor, facetFields: [] }),
      }),
    enabled,
  });
}

export function useDocumentsKeysetGroups(
  request: KeysetBaseRequest,
  enabled: boolean
) {
  const client = useApiClient();
  const identity = usePagedListIdentity();
  const { facetFields: _facetFields, ...groupsRequest } = request;
  return useQuery({
    queryKey: [
      ...documentKeys.lists(),
      "keyset-groups",
      identity,
      { ...groupsRequest, view: ListPageView.Groups },
    ],
    queryFn: () => readDocumentsKeysetGroups(client, groupsRequest),
    enabled,
  });
}

export function useDocumentsKeysetFacets(
  request: KeysetBaseRequest,
  enabled: boolean
) {
  const client = useApiClient();
  const identity = usePagedListIdentity();
  const batches = batchDocumentFacetFields(request.facetFields ?? []);
  return useQueries({
    queries: batches.map((facetFields) => ({
      queryKey: [
        ...documentKeys.lists(),
        "keyset-facets",
        identity,
        { ...request, facetFields },
      ],
      queryFn: () =>
        readDocumentsKeysetPage(client, {
          ...request,
          limit: 1,
          facetFields,
        }),
      enabled,
    })),
  });
}

export function batchDocumentFacetFields(
  fields: readonly string[]
): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < fields.length; index += LIST_QUERY_MAX_CLAUSES) {
    batches.push(fields.slice(index, index + LIST_QUERY_MAX_CLAUSES));
  }
  return batches;
}
