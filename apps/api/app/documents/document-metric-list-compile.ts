import type { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import { customFieldIdOf } from "@repo/api/src/types/document-list-query-capabilities";
import {
  LIST_QUERY_MAX_CLAUSES,
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefusal as ListRejection,
} from "@repo/api/src/types/list-query-expression";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import type { CompiledListQuery } from "@/lib/list-compiler/compile-list-query";
import { compileListQuery } from "@/lib/list-compiler/compile-list-query";
import { resolveDocumentListCustomFields } from "./document-list-custom-field-sql";
import { documentListDefinition } from "./document-list-definition";
import { documentListLegacyRequest } from "./document-list-legacy-request";
import {
  compileDocumentList,
  hasCustomFieldDimension,
} from "./document-list-offset-read";
import type { DocumentListQueryOptions } from "./document-list-options";

export type DocumentMetricCompileError =
  | CustomFieldQueryRejection
  | ListRejection;

export async function compileDocumentMetricList(
  options: Omit<DocumentListQueryOptions, "limit" | "offset"> & {
    listQuery?: ListQueryExpression;
  },
  now: Date
): Promise<Result<CompiledListQuery, DocumentMetricCompileError>> {
  if (options.listQuery === undefined) {
    return compileDocumentList(options, now);
  }
  const legacy = documentListLegacyRequest(options);
  const filters = [
    ...(legacy.expression.filters ?? []),
    ...(options.listQuery.filters ?? []),
  ];
  if (filters.length > LIST_QUERY_MAX_CLAUSES) {
    return ResultHelpers.err(ListQueryRefusal.TooManyClauses);
  }
  const expression: ListQueryExpression = {
    version: options.listQuery.version,
    ...(filters.length === 0 ? {} : { filters }),
  };
  const custom = await resolveDocumentListCustomFields(
    expression,
    options.organizationId
  );
  if (!custom.ok) {
    return ResultHelpers.err(custom.rejection);
  }
  const compiled = compileListQuery(
    documentListDefinition(legacy.scope, now, custom.fields),
    { expression, search: legacy.search, limit: 1 }
  );
  return compiled.ok
    ? ResultHelpers.ok(compiled.compiled)
    : ResultHelpers.err(compiled.refused.code);
}

export function metricScopeHasCustomFieldDimension(
  options: Parameters<typeof compileDocumentMetricList>[0]
): boolean {
  return (
    hasCustomFieldDimension(options) ||
    (options.listQuery?.filters ?? []).some(
      (filter) => customFieldIdOf(filter.field) !== undefined
    )
  );
}
