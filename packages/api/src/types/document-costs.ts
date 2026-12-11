import { z } from "zod";
import {
  DOCUMENT_LIST_MAX_RECENCY_DAYS,
  DOCUMENT_LIST_MAX_SEARCH_LENGTH,
  DOCUMENT_LIST_MIN_RECENCY_DAYS,
  DocumentStatus,
  DocumentType,
  DocumentTypeInput,
  IssueStatus,
  normalizeDocumentType,
} from "./document";
import { DOCUMENT_METRIC_TREND_DAYS } from "./document-list-summary.ts";
import {
  customFieldFilterSetSchema,
  documentMetricScopeIdsSchema,
} from "./document-metric-scope.ts";
import { listQueryExpressionSchema } from "./list-query-expression-schema.ts";

export const DOCUMENT_COST_BATCH_SIZE = 500;

export const documentCostWindowSchema = z.object({
  startDate: z.iso.datetime().optional(),
  endDate: z.iso.datetime().optional(),
});
export type DocumentCostWindow = z.infer<typeof documentCostWindowSchema>;

export const DOCUMENT_COST_SUBTYPES = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Doc,
  DocumentType.Feature,
] as const;

/** As long as the board page admits its cursor (`projectArtifactBoardPageQueryValidator`). */
const PROJECT_LIST_FILTERS_MAX_LENGTH = 16_384;

export const documentCostScopeSchema = z
  .object({
    artifactIds: z.array(z.uuid()).max(DOCUMENT_COST_BATCH_SIZE).optional(),
    types: z
      .array(
        z.enum([
          DocumentType.Doc,
          DocumentType.Prd,
          DocumentType.ImplementationPlan,
          DocumentType.Feature,
          DocumentTypeInput.Issue,
        ])
      )
      .min(1)
      .max(5)
      .transform((types) => [...new Set(types.map(normalizeDocumentType))])
      .optional(),
    projectId: z.uuid().optional(),
    allArtifactTypes: z.boolean().optional(),
    /**
     * ISS-14615: "Extend it for branches and mixed project filters, including
     * Branches type selection." The project's Branches tab prices the branch
     * artifacts in `projectId`. Admitted only beside `projectId` and alone,
     * like `allArtifactTypes`: no document-list filter describes a branch.
     */
    branchesOnly: z.boolean().optional(),
    /**
     * ISS-14615: a filtered All Artifacts project view prices the artifacts of
     * every cost-eligible kind its filters match, branches included, so its
     * cost covers the population the view's matching total counts. The
     * project list's filters, in the board route's query encoding
     * (`projectArtifactBoardFilterSearch`), which the server decodes with the
     * board's own validator. Admitted only beside `projectId` and alone.
     */
    projectListFilters: z
      .string()
      .min(1)
      .max(PROJECT_LIST_FILTERS_MAX_LENGTH)
      .optional(),
    search: z.string().max(DOCUMENT_LIST_MAX_SEARCH_LENGTH).optional(),
    assigneeId: z.string().optional(),
    createdById: z.uuid().optional(),
    status: z.array(z.enum({ ...DocumentStatus, ...IssueStatus })).optional(),
    recencyDays: z
      .number()
      .min(DOCUMENT_LIST_MIN_RECENCY_DAYS)
      .max(DOCUMENT_LIST_MAX_RECENCY_DAYS)
      .optional(),
    assigneeIds: documentMetricScopeIdsSchema.optional(),
    includeUnassigned: z.boolean().optional(),
    tagIds: documentMetricScopeIdsSchema.optional(),
    favoritesOnly: z.boolean().optional(),
    customFieldFilters: customFieldFilterSetSchema.optional(),
    listQuery: listQueryExpressionSchema.optional(),
  })
  .strict()
  .refine(
    (scope) =>
      scope.branchesOnly !== true || isSoleProjectScope(scope, "branchesOnly"),
    {
      message:
        "branchesOnly prices a project's branches and admits no other filter",
    }
  )
  .refine(
    (scope) =>
      scope.projectListFilters === undefined ||
      isSoleProjectScope(scope, "projectListFilters"),
    {
      message:
        "projectListFilters prices a filtered project and admits no other filter",
    }
  )
  .refine(
    (scope) =>
      scope.allArtifactTypes !== true ||
      isSoleProjectScope(scope, "allArtifactTypes"),
    {
      message:
        "allArtifactTypes prices a whole project and admits no other filter",
    }
  );
export type DocumentCostScope = z.infer<typeof documentCostScopeSchema>;

export const documentCostsRequestSchema = documentCostWindowSchema
  .extend({
    artifactIds: z.array(z.uuid()).max(DOCUMENT_COST_BATCH_SIZE),
    scope: documentCostScopeSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      !(value.startDate && value.endDate) ||
      Date.parse(value.startDate) < Date.parse(value.endDate),
    { message: "startDate must precede endDate" }
  );
export type DocumentCostsRequest = z.infer<typeof documentCostsRequestSchema>;

export const documentCostTrendlineSchema = z
  .array(z.number().finite().nonnegative().nullable())
  .length(DOCUMENT_METRIC_TREND_DAYS);

export const documentCostCoverageSchema = z
  .object({
    documentCount: z.number().int().nonnegative(),
    measuredDocumentCount: z.number().int().nonnegative(),
    unknownDocumentCount: z.number().int().nonnegative(),
  })
  .refine(
    (coverage) =>
      coverage.measuredDocumentCount + coverage.unknownDocumentCount ===
      coverage.documentCount,
    { message: "measured and unknown documents must partition the population" }
  );
export type DocumentCostCoverage = z.infer<typeof documentCostCoverageSchema>;

export const documentCostTrendlinesSchema = z.object({
  startDate: z.iso.datetime(),
  endDate: z.iso.datetime(),
  totalEstimatedCost: documentCostTrendlineSchema,
  medianEstimatedCost: documentCostTrendlineSchema,
  measuredSubsetTotalEstimatedCost: documentCostTrendlineSchema.optional(),
  measuredSubsetMedianEstimatedCost: documentCostTrendlineSchema.optional(),
  coverage: z
    .array(documentCostCoverageSchema)
    .length(DOCUMENT_METRIC_TREND_DAYS)
    .optional(),
});

export const documentCostSchema = z.object({
  artifactId: z.uuid(),
  trendline: documentCostTrendlineSchema.optional(),
  totalEstimatedCost: z.number().finite().nonnegative().optional(),
});
export type DocumentCost = z.infer<typeof documentCostSchema>;

export const documentCostsResponseSchema = z.object({
  artifacts: z.array(documentCostSchema),
  trendlines: documentCostTrendlinesSchema.optional(),
  totalEstimatedCost: z.number().finite().nonnegative().optional(),
  medianEstimatedCost: z.number().finite().nonnegative().optional(),
  measuredSubsetTotalEstimatedCost: z
    .number()
    .finite()
    .nonnegative()
    .optional(),
  measuredSubsetMedianEstimatedCost: z
    .number()
    .finite()
    .nonnegative()
    .optional(),
  coverage: documentCostCoverageSchema.optional(),
  attributionContractVersion: z.number().int().positive().optional(),
  sessionCosts: z
    .array(
      z.object({
        sessionId: z.uuid(),
        trendline: documentCostTrendlineSchema.optional(),
        totalEstimatedCost: z.number().finite().nonnegative().optional(),
      })
    )
    .optional(),
});
export type DocumentCostsResponse = z.infer<typeof documentCostsResponseSchema>;

/** A project-only scope mode stands beside `projectId` and nothing else. */
function isSoleProjectScope(
  scope: Record<string, unknown> & { projectId?: string },
  mode: string
): boolean {
  return (
    scope.projectId !== undefined &&
    Object.keys(scope).every((key) => key === mode || key === "projectId")
  );
}
