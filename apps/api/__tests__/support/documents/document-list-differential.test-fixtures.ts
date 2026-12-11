import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import {
  type CustomFieldFilter,
  CustomFieldFilterOperator,
  CustomFieldSortDirection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  type ArtifactStatus,
  DocumentListRecency,
  DocumentType,
  DocumentTypeAlias,
  type DocumentTypeInput,
} from "@repo/api/src/types/document";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { DocumentListScope } from "@/app/documents/document-list-definition";
import {
  documentListLegacyRequest,
  legacyCustomFieldSort,
} from "@/app/documents/document-list-legacy-request";
import type { DocumentListQueryOptions } from "@/app/documents/document-list-options";

export type Corpus = {
  organizationId: string;
  viewerId: string;
  userIds: string[];
  projectIds: string[];
  tagIds: string[];
  enumFieldId: string;
  enumOptionIds: string[];
  textFieldId: string;
  numberFieldId: string;
  words: readonly string[];
  textFilterValues: readonly string[];
  textSortValue: ReadonlyMap<string, string | null>;
  statuses: string[];
  emptySlug: Set<string>;
  unassigned: Set<string>;
  now: number;
};

export type LegacyCombination = {
  options: Partial<
    Pick<
      DocumentListQueryOptions,
      | "type"
      | "types"
      | "projectId"
      | "unassignedProject"
      | "assigneeId"
      | "recencyDays"
      | "includeArchivedProjects"
      | "hideCompletedItems"
      | "search"
      | "status"
      | "priority"
      | "tagIds"
      | "favoritesOnly"
      | "assigneeIds"
      | "includeUnassigned"
      | "dateWindow"
      | "sort"
    >
  >;
  customField: CustomFieldQueryParams;
};

const DAY_MS = 86_400_000;

export function randomCombination(
  random: () => number,
  corpus: Corpus
): LegacyCombination {
  const chance = (p: number) => random() < p;
  const pick = <T>(values: readonly T[]): T =>
    values[Math.floor(random() * values.length)] as T;
  const some = <T>(values: readonly T[]): T[] => {
    const chosen = values.filter(() => chance(0.5));
    return chosen.length > 0 ? chosen : [pick(values)];
  };
  const types: DocumentTypeInput[] = [
    DocumentType.Prd,
    DocumentType.Doc,
    DocumentType.ImplementationPlan,
    DocumentType.Feature,
    DocumentTypeAlias.Issue,
  ];
  const options: LegacyCombination["options"] = {};
  if (chance(0.2)) {
    options.type = pick(types);
  }
  if (chance(0.25)) {
    options.types = some(types);
  }
  if (chance(0.15)) {
    options.projectId = pick(corpus.projectIds);
  } else if (chance(0.2)) {
    options.unassignedProject = true;
  }
  if (chance(0.15)) {
    options.assigneeId = pick(corpus.userIds);
  }
  if (chance(0.25)) {
    options.recencyDays = pick([7, 14, DocumentListRecency.All]);
  }
  if (chance(0.25)) {
    options.includeArchivedProjects = pick([true, false]);
  }
  if (chance(0.15)) {
    options.hideCompletedItems = true;
  }
  if (chance(0.2)) {
    options.search = pick([
      ...corpus.words.map((word) => word.slice(1, 4)),
      "ISS-1",
      "%",
    ]);
  }
  if (chance(0.25)) {
    options.status = some(corpus.statuses) as ArtifactStatus[];
  }
  if (chance(0.25)) {
    options.priority = some<PriorityFilterValue>([
      ...Object.values(Priority),
      PRIORITY_UNSET_VALUE,
    ]);
  }
  if (chance(0.2)) {
    options.tagIds = some(corpus.tagIds);
  }
  if (chance(0.15)) {
    options.favoritesOnly = true;
  }
  if (chance(0.15)) {
    options.assigneeIds = some(corpus.userIds);
    options.includeUnassigned = chance(0.5);
  } else if (chance(0.05)) {
    options.includeUnassigned = true;
  }
  if (chance(0.2)) {
    const from = corpus.now - (2 + Math.floor(random() * 8)) * DAY_MS;
    options.dateWindow = {
      field: pick([ArtifactDateField.UpdatedAt, ArtifactDateField.CreatedAt]),
      from: new Date(from),
      to: new Date(from + (1 + Math.floor(random() * 6)) * DAY_MS),
    };
  }
  const customField: CustomFieldQueryParams = {};
  if (chance(0.5)) {
    options.sort = {
      key: pick(Object.values(AssignedTreeSortKey)),
      direction: pick(Object.values(AssignedTreeSortDirection)),
    };
  } else if (chance(0.3)) {
    customField.customFieldSortId = pick([
      corpus.enumFieldId,
      corpus.textFieldId,
      corpus.numberFieldId,
    ]);
    customField.customFieldSortDir = pick(
      Object.values(CustomFieldSortDirection)
    );
  }
  if (chance(0.2)) {
    customField.customFieldFilters = [randomCustomFieldFilter(random, corpus)];
  }
  return { options, customField };
}

function randomCustomFieldFilter(
  random: () => number,
  corpus: Corpus
): CustomFieldFilter {
  const pick = <T>(values: readonly T[]): T =>
    values[Math.floor(random() * values.length)] as T;
  const operator = pick(Object.values(CustomFieldFilterOperator));
  const [fieldId, values] = pick<[string, string[]]>([
    [corpus.enumFieldId, corpus.enumOptionIds.slice(0, 2)],
    [corpus.textFieldId, [...corpus.textFilterValues]],
    [corpus.numberFieldId, ["1", "2"]],
  ]);
  return operator === CustomFieldFilterOperator.IsAnyOf
    ? { fieldId, operator, values }
    : { fieldId, operator };
}

export function legacyOptions(
  corpus: Corpus,
  { options, customField }: LegacyCombination
): DocumentListQueryOptions {
  return {
    organizationId: corpus.organizationId,
    viewerUserId: corpus.viewerId,
    ...options,
    ...(customField.customFieldFilters
      ? { customFieldFilters: customField.customFieldFilters }
      : {}),
    customFieldSort: legacyCustomFieldSort(
      customField.customFieldSortId,
      customField.customFieldSortDir
    ),
  };
}

export function legacyToKeyset(
  corpus: Corpus,
  combination: LegacyCombination
): {
  scope: Omit<DocumentListScope, "organizationId" | "viewerUserId">;
  listQuery: ListQueryExpression;
  search: string | undefined;
} {
  const {
    scope: { organizationId: _org, viewerUserId: _viewer, ...scope },
    expression,
    search,
  } = documentListLegacyRequest(legacyOptions(corpus, combination));
  return { scope, listQuery: expression, search };
}

export type CustomFieldQueryParams = {
  customFieldSortId?: string;
  customFieldSortDir?: CustomFieldSortDirection;
  customFieldFilters?: CustomFieldFilter[];
};
