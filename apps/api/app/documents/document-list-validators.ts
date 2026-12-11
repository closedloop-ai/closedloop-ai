import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { CustomFieldSortDirection } from "@repo/api/src/types/custom-field-list-query";
import {
  DOCUMENT_LIST_MAX_LIMIT,
  DOCUMENT_LIST_MAX_RECENCY_DAYS,
  DOCUMENT_LIST_MAX_SEARCH_LENGTH,
  DOCUMENT_LIST_MIN_RECENCY_DAYS,
  DocumentListRecency,
  DocumentTypeInput,
  documentTypeInputSchema,
} from "@repo/api/src/types/document";
import {
  customFieldIdOf,
  documentListQueryCapabilityFor,
} from "@repo/api/src/types/document-list-query-capabilities";
import {
  DOCUMENT_LIST_FIELD_BY_LEGACY_PARAM,
  DOCUMENT_LIST_KEYSET_RETIRED_PARAMS,
} from "@repo/api/src/types/document-list-query-registry";
import { DOCUMENT_SUMMARY_ID_BATCH_SIZE } from "@repo/api/src/types/document-list-summary";
import {
  customFieldFilterSetSchema,
  documentMetricScopeIdsSchema,
} from "@repo/api/src/types/document-metric-scope";
import { LIST_PAGE_GROUP_PARAM_MAX_LENGTH } from "@repo/api/src/types/list-page-contract";
import {
  addListPageIncludeAggregatesIssues,
  addListPageRequestIssues,
  addListPageSecondaryGroupIssues,
  listPageIncludeAggregatesShape,
  listPageRequestShape,
  listPageSecondaryGroupShape,
} from "@repo/api/src/types/list-page-contract-schema";
import { LIST_QUERY_MAX_CLAUSES } from "@repo/api/src/types/list-query-expression";
import { listQueryExpressionSchema } from "@repo/api/src/types/list-query-expression-schema";
import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import { z } from "zod";
import { uuidOrSlug } from "@/lib/identifier-utils";
import { createListPageBoundaryPreprocess } from "@/lib/list-query-param";
import {
  addArtifactDateWindowIssues,
  artifactDateWindowShape,
} from "@/lib/validators/artifact-date-window";
import {
  ANY_ARTIFACT_STATUS_COUNT,
  anyArtifactStatusEnum,
} from "@/lib/validators/artifact-status";

const documentTypeEnum = documentTypeInputSchema;

export const queryBooleanSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

export const LIST_RECENCY_DAYS_QUERY_SCHEMA = z.union([
  z.literal(DocumentListRecency.All),
  z.coerce
    .number()
    .int()
    .min(DOCUMENT_LIST_MIN_RECENCY_DAYS)
    .max(DOCUMENT_LIST_MAX_RECENCY_DAYS),
]);

export const documentListFilterShape = z
  .object({
    type: documentTypeEnum.optional(),
    types: z
      .array(documentTypeEnum)
      .min(1)
      .max(Object.keys(DocumentTypeInput).length)
      .optional(),
    projectId: uuidOrSlug().optional(),
    assigneeId: z.uuid().optional(),
    createdById: z.uuid().optional(),
    unassignedProject: queryBooleanSchema.optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(DOCUMENT_LIST_MAX_LIMIT)
      .optional(),
    offset: z.coerce.number().int().min(0).optional(),
    includeTotal: queryBooleanSchema.optional(),
    recencyDays: LIST_RECENCY_DAYS_QUERY_SCHEMA.optional(),
    includeArchivedProjects: queryBooleanSchema.optional(),
    customFieldSortId: z.uuid().optional(),
    customFieldSortDir: z
      .enum([CustomFieldSortDirection.Asc, CustomFieldSortDirection.Desc])
      .optional(),
    customFieldFilters: z
      .string()
      .transform((raw, ctx) => {
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          ctx.addIssue({
            code: "custom",
            message: "customFieldFilters must be valid JSON",
          });
          return z.NEVER;
        }
      })
      .pipe(customFieldFilterSetSchema)
      .optional(),
    search: z
      .string()
      .trim()
      .min(1)
      .max(DOCUMENT_LIST_MAX_SEARCH_LENGTH)
      .optional(),
    status: z
      .array(z.string().trim().pipe(anyArtifactStatusEnum))
      .min(1)
      .max(ANY_ARTIFACT_STATUS_COUNT)
      .optional(),
    priority: z
      .array(z.string().trim().pipe(z.enum(PRIORITY_FILTER_VALUES)))
      .min(1)
      .max(PRIORITY_FILTER_VALUES.length)
      .optional(),
    tagIds: documentMetricScopeIdsSchema.optional(),
    favoritesOnly: queryBooleanSchema.optional(),
    hideCompletedItems: queryBooleanSchema.optional(),
    ...artifactDateWindowShape,
    sortBy: z.enum(AssignedTreeSortKey).optional(),
    sortDir: z.enum(AssignedTreeSortDirection).optional(),
    groupBy: z.enum(ArtifactGroupByMode).optional(),
    pageIndex: z.coerce.number().int().min(0).optional(),
  })
  .strict();

export const findDocumentsQueryValidator = documentListFilterShape
  .refine(
    (query) =>
      query.customFieldSortDir === undefined ||
      query.customFieldSortId !== undefined,
    {
      message: "customFieldSortDir requires customFieldSortId",
      path: ["customFieldSortDir"],
    }
  )
  .refine((query) => query.offset === undefined || query.limit !== undefined, {
    message: "offset requires limit",
    path: ["offset"],
  })
  .refine((query) => !query.includeTotal || query.limit !== undefined, {
    message: "includeTotal requires limit",
    path: ["includeTotal"],
  })
  .refine(
    (query) => query.sortDir === undefined || query.sortBy !== undefined,
    {
      message: "sortDir requires sortBy, which names the column it orders",
      path: ["sortDir"],
    }
  )
  .refine((query) => query.sortBy === undefined || query.limit !== undefined, {
    message: "sortBy requires limit, which selects the ordered read",
    path: ["sortBy"],
  })
  .refine(
    (query) =>
      query.sortBy === undefined || query.customFieldSortId === undefined,
    {
      message: "sortBy and customFieldSortId are two orderings; send one",
      path: ["sortBy"],
    }
  )
  .refine(
    (query) =>
      query.customFieldSortId === undefined ||
      query.groupBy === undefined ||
      query.groupBy === ArtifactGroupByMode.None,
    {
      message: "groupBy and customFieldSortId are two orderings; send one",
      path: ["groupBy"],
    }
  )
  .superRefine(addArtifactDateWindowIssues)
  .superRefine(addDocumentListGroupingIssues);

export const documentSummaryQueryValidator = documentListFilterShape
  .extend({
    artifactIds: z.preprocess(
      (value) =>
        Array.isArray(value) && value.length === 1 && value[0] === ""
          ? []
          : value,
      z.array(z.uuid()).max(DOCUMENT_SUMMARY_ID_BATCH_SIZE).optional()
    ),
    assigneeIds: documentMetricScopeIdsSchema.optional(),
    includeUnassigned: queryBooleanSchema.optional(),
    listQuery: listQueryExpressionSchema.optional(),
  })
  .omit({
    limit: true,
    offset: true,
    includeTotal: true,
    customFieldSortId: true,
    customFieldSortDir: true,
    sortBy: true,
    sortDir: true,
    groupBy: true,
    pageIndex: true,
  })
  .superRefine(addArtifactDateWindowIssues);

export const findDocumentsKeysetQueryValidator = z.preprocess(
  createListPageBoundaryPreprocess({
    capabilityFor: documentListQueryCapabilityFor,
    fieldByLegacyParam: DOCUMENT_LIST_FIELD_BY_LEGACY_PARAM,
    isMixedParam: (name) =>
      DOCUMENT_LIST_FIELD_BY_LEGACY_PARAM.has(name) ||
      DOCUMENT_LIST_KEYSET_RETIRED_PARAMS.has(name),
  }),
  documentListFilterShape
    .pick({
      type: true,
      types: true,
      projectId: true,
      assigneeId: true,
      createdById: true,
      unassignedProject: true,
      recencyDays: true,
      includeArchivedProjects: true,
      hideCompletedItems: true,
    })
    .extend({
      ...listPageRequestShape(DOCUMENT_LIST_MAX_SEARCH_LENGTH),
      ...listPageSecondaryGroupShape,
      ...listPageIncludeAggregatesShape,
      facetFields: z
        .array(
          z
            .string()
            .max(LIST_PAGE_GROUP_PARAM_MAX_LENGTH)
            .refine((field) => customFieldIdOf(field) !== undefined, {
              message: "facetFields names customField:<uuid> fields only",
            })
        )
        .min(1)
        .max(LIST_QUERY_MAX_CLAUSES)
        .optional(),
    })
    .strict()
    .superRefine((query, ctx) => {
      addListPageRequestIssues(query, ctx);
      addListPageSecondaryGroupIssues(query, ctx);
      addListPageIncludeAggregatesIssues(query, ctx);
    })
);

export function addDocumentListGroupingIssues(
  query: {
    groupBy?: ArtifactGroupByMode;
    pageIndex?: number;
    offset?: number;
    limit?: number;
    includeTotal?: boolean;
  },
  ctx: z.RefinementCtx
): void {
  const isGrouped =
    query.groupBy !== undefined && query.groupBy !== ArtifactGroupByMode.None;
  if (isGrouped && query.offset !== undefined) {
    ctx.addIssue({
      code: "custom",
      message:
        "offset is a row offset and does not apply to a grouped read; use pageIndex",
      path: ["offset"],
    });
  }
  if (!isGrouped && query.pageIndex !== undefined) {
    ctx.addIssue({
      code: "custom",
      message: "pageIndex applies only to a grouped read; use offset",
      path: ["pageIndex"],
    });
  }
  if (isGrouped && query.includeTotal !== true) {
    ctx.addIssue({
      code: "custom",
      message:
        "groupBy requires includeTotal, because a grouped read answers with sections",
      path: ["groupBy"],
    });
  }
  if (isGrouped && query.limit === undefined) {
    ctx.addIssue({
      code: "custom",
      message:
        "groupBy requires limit, which is the page size sections pack into",
      path: ["groupBy"],
    });
  }
}
