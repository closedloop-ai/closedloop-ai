import { z } from "zod";
import {
  CUSTOM_FIELD_FILTER_MAX_FACETS,
  CUSTOM_FIELD_FILTER_MAX_VALUES,
  type CustomFieldFilter,
  CustomFieldFilterOperator,
} from "./custom-field-list-query.ts";
import type { FindDocumentsOptions } from "./document.ts";
import type { ListQueryExpression } from "./list-query-expression.ts";

export type DocumentMetricScopeFilters = {
  assigneeIds?: string[];
  includeUnassigned?: boolean;
  customFieldFilters?: CustomFieldFilter[];
  listQuery?: ListQueryExpression;
};

export type DocumentSummaryParams = FindDocumentsOptions &
  DocumentMetricScopeFilters;

export const DOCUMENT_METRIC_SCOPE_MAX_IDS = 500;

export const customFieldFilterSchema = z
  .object({
    fieldId: z.uuid(),
    operator: z.enum([
      CustomFieldFilterOperator.IsAnyOf,
      CustomFieldFilterOperator.IsEmpty,
      CustomFieldFilterOperator.IsNotEmpty,
    ]),
    values: z.array(z.string()).max(CUSTOM_FIELD_FILTER_MAX_VALUES).optional(),
  })
  .strict();

export const customFieldFilterSetSchema = z
  .array(customFieldFilterSchema)
  .max(CUSTOM_FIELD_FILTER_MAX_FACETS);

export const documentMetricScopeIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(DOCUMENT_METRIC_SCOPE_MAX_IDS);

export const DOCUMENT_SUMMARY_MAX_QUERY_LENGTH = 6000;
