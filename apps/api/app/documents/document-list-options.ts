import type { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import type {
  CustomFieldFilter,
  CustomFieldSort,
} from "@repo/api/src/types/custom-field-list-query";
import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import type { DocumentListScopeConstraints } from "./document-list-query";

export type DocumentListCustomFieldContext = {
  customFieldFilters?: CustomFieldFilter[];
  customFieldSort?: CustomFieldSort;
};

export type DocumentListQueryOptions = FindDocumentsOptions & {
  organizationId: string;
  sectionOrdering?: ArtifactSectionOrdering;
} & DocumentListCustomFieldContext &
  DocumentListScopeConstraints;
