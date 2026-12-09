import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import type { DocumentMetricScopeFilters } from "@repo/api/src/types/document-metric-scope";

export type DocumentMetricScopeQuery = Omit<
  FindDocumentsOptions,
  "limit" | "offset"
> &
  DocumentMetricScopeFilters & { organizationId: string };
