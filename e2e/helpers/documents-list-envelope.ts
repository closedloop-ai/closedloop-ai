import {
  type DocumentWithProject,
  documentTypeInputSchema,
  normalizeDocumentType,
} from "@repo/api/src/types/document.ts";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry.ts";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract.ts";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression.ts";
import { listQueryExpressionSchema } from "@repo/api/src/types/list-query-expression-schema.ts";

const KEYSET_PAGE_NOW = new Date().toISOString();

export function answerDocumentsList(url: URL, served: DocumentWithProject[]) {
  if (url.searchParams.get("pageMode") === ListPageMode.Keyset) {
    const limit = Number(url.searchParams.get("limit"));
    const offset = Number(url.searchParams.get("cursor") ?? "0");
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    ) {
      throw new Error("Invalid keyset fixture page request");
    }
    const ordered = keysetOrder(url, served);
    const items = ordered.slice(offset, offset + limit);
    const nextOffset = offset + items.length;
    const hasMore = nextOffset < ordered.length;
    return {
      items,
      ...(offset === 0 ? { total: served.length } : {}),
      ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
      hasMore,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit,
        now: KEYSET_PAGE_NOW,
      },
    };
  }
  if (url.searchParams.get("includeTotal") !== "true") {
    return served;
  }
  const limit = Number(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const items = served.slice(offset, offset + limit);
  const requestedTypes = url.searchParams
    .getAll("types")
    .flatMap((value) => value.split(","));
  const types =
    requestedTypes.length > 0
      ? requestedTypes.map((type) => documentTypeInputSchema.parse(type))
      : undefined;
  return {
    ...(types
      ? { appliedTypes: [...new Set(types.map(normalizeDocumentType))] }
      : {}),
    hasMore: offset + items.length < served.length,
    items,
    limit,
    offset,
    total: served.length,
  };
}

function keysetOrder(
  url: URL,
  served: DocumentWithProject[]
): DocumentWithProject[] {
  const raw = url.searchParams.get(LIST_QUERY_EXPRESSION_PARAM);
  const sort =
    raw === null
      ? undefined
      : listQueryExpressionSchema.parse(JSON.parse(raw)).sorts?.[0];
  if (sort?.field !== DocumentListField.Title) {
    return served;
  }
  const sign = sort.direction === ListSortDirection.Desc ? -1 : 1;
  return [...served].sort(
    (left, right) =>
      sign * left.title.localeCompare(right.title) ||
      right.id.localeCompare(left.id)
  );
}

/**
 * The document types a list read asks for, whether sent as one comma list or
 * as repeated params, under `types` or `type`.
 */
export function requestedListTypes(url: URL): string[] {
  return [
    ...url.searchParams.getAll("types"),
    ...url.searchParams.getAll("type"),
  ].flatMap((value) => value.split(","));
}
