import {
  type BranchListResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { branchLastActiveCohortSchema } from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_OFFSET_CURSOR_PATTERN,
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
  BranchListCapability,
  BranchListFacetAvailability,
  isBranchListServerPageSize,
} from "@repo/api/src/types/branch-list-contract";
import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { z } from "zod";
import { branchPageHasUnservedRows } from "../lib/branch-continuation-pages";

const finiteNumberSchema = z.number().finite();
const nullableFiniteNumberSchema = finiteNumberSchema.nullable();
const nullableIntegerSchema = z.number().int().nullable();
const optionalArtifactIdSchema = z
  .unknown()
  .optional()
  .transform((value) =>
    typeof value === "string" && value.length > 0 ? value : undefined
  );
const branchServerPageRowSchema = z
  .object({
    id: z.string().min(1),
    artifactId: optionalArtifactIdSchema,
    branchName: z.string().min(1),
    baseBranch: z.string().nullable(),
    repoFullName: z.string().nullable(),
    owner: z.string().nullable(),
    status: z.string().nullable(),
    prNumber: nullableIntegerSchema,
    prTitle: z.string().nullable(),
    prState: z.string().nullable(),
    prUrl: z.string().nullable(),
    multiPrWarning: z.boolean(),
    checksStatus: z.string().nullable(),
    checksPassed: nullableIntegerSchema,
    checksTotal: nullableIntegerSchema,
    reviewDecision: z.string().nullable(),
    ahead: nullableIntegerSchema,
    behind: nullableIntegerSchema,
    additions: nullableIntegerSchema,
    deletions: nullableIntegerSchema,
    filesChanged: nullableIntegerSchema,
    lastActivityAt: z.string(),
    sessionIds: z.array(z.string()),
    estimatedCostUsd: nullableFiniteNumberSchema,
    attributedCostUsd: nullableFiniteNumberSchema.optional(),
  })
  .passthrough();
const branchListFacetResultSchema = z
  .object({
    availability: z.enum(Object.values(BranchListFacetAvailability)),
    options: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          count: z.number().int().min(0),
        })
        .passthrough()
    ),
  })
  .passthrough();
const branchListFacetsSchema = z
  .object({
    names: branchListFacetResultSchema,
    owners: branchListFacetResultSchema,
    collaborators: branchListFacetResultSchema,
    statuses: branchListFacetResultSchema,
    pullRequests: branchListFacetResultSchema,
    lastActiveRanges: branchListFacetResultSchema,
    repositories: branchListFacetResultSchema,
    tags: branchListFacetResultSchema,
  })
  .passthrough();
const numericMapSchema = protoSafeRecord(z.string(), finiteNumberSchema);
const countMapSchema = protoSafeRecord(z.string(), z.number().int().min(1));
const branchServerPageSizeSchema = z
  .number()
  .int()
  .refine(isBranchListServerPageSize, {
    message: "unsupported Branches server page size",
  });
const branchServerPageInfoSchema = z
  .object({
    capability: z.literal(BranchListCapability.ServerPaginationV1),
    limit: branchServerPageSizeSchema,
    offset: z.number().int().min(0),
    requestedOffset: z.number().int().min(0),
    now: z.string().datetime(),
    // Older or skewed producers can still serve numbered pages.
    continuation: z
      .object({
        nextCursor: z
          .string()
          .regex(BRANCH_LIST_OFFSET_CURSOR_PATTERN)
          .optional(),
      })
      .optional()
      .catch(undefined),
  })
  .passthrough()
  .superRefine((value, context) => {
    if (value.offset % value.limit !== 0) {
      context.addIssue({
        code: "custom",
        message: "offset must align to the page limit",
        path: ["offset"],
      });
    }
    if (value.requestedOffset % value.limit !== 0) {
      context.addIssue({
        code: "custom",
        message: "requestedOffset must align to the page limit",
        path: ["requestedOffset"],
      });
    }
  });

const optionalLastActiveCohortSchema = z
  .unknown()
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }
    const parsed = branchLastActiveCohortSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  });

export const branchServerPageResponseSchema = z
  .object({
    items: z
      .array(branchServerPageRowSchema)
      .max(BRANCH_LIST_SERVER_PAGE_SIZE_MAX),
    total: z.number().int().min(0),
    viewerScope: z.enum(Object.values(BranchViewerScope)),
    hasMore: z.boolean().optional(),
    readSource: z.string().optional(),
    pageInfo: branchServerPageInfoSchema,
    facets: branchListFacetsSchema,
    sessionCostUsd: numericMapSchema.optional(),
    lifetimeSessionCostUsd: numericMapSchema.optional(),
    sessionBranchCount: countMapSchema.optional(),
    lastActiveCohort: optionalLastActiveCohortSchema,
  })
  .passthrough()
  .superRefine((value, context) => {
    const { limit, offset } = value.pageInfo;
    const reached = offset + value.items.length;
    if (value.items.length > limit) {
      context.addIssue({
        code: "custom",
        message: "items must not exceed the page limit",
        path: ["items"],
      });
    }
    if (reached > value.total) {
      context.addIssue({
        code: "custom",
        message: "items must not reach past the reported total",
        path: ["items"],
      });
    }
    if (value.hasMore === false && reached < value.total) {
      context.addIssue({
        code: "custom",
        message:
          "a truncated page: hasMore is false while rows counted in total were never delivered",
        path: ["hasMore"],
      });
    }
    if (value.hasMore === true && reached >= value.total) {
      context.addIssue({
        code: "custom",
        message: "hasMore is true while the page already reached the total",
        path: ["hasMore"],
      });
    }
  })
  .transform((value) => {
    const page = value.pageInfo;
    if (
      !branchPageHasUnservedRows(value) ||
      page.offset !== page.requestedOffset ||
      page.continuation?.nextCursor
    ) {
      return value;
    }
    // A bounded ordinary page with rows outstanding cannot end a cursor walk.
    const { continuation: _incomplete, ...numberedPage } = page;
    return { ...value, pageInfo: numberedPage };
  });

export function parseBranchServerPageResponse(
  value: unknown
): BranchListResponse {
  return branchServerPageResponseSchema.parse(value) as BranchListResponse;
}
