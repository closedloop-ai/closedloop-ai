import {
  ArtifactSubtypeInput,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import { resolveArtifactDateWindow } from "@repo/api/src/types/artifact-date-filter";
import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import {
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import {
  ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM,
  ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS,
  AssignedArtifactTreeParam,
  type AssignedArtifactTreeResponse,
  PROJECT_TREE_MAX_ROOT_LIMIT,
} from "@repo/api/src/types/project-tree";
import { z } from "zod";
import { resolveArtifactSectionOrdering } from "@/lib/artifact-section-ordering";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { repeatedQueryArray } from "@/lib/repeated-query-array";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  addArtifactDateWindowIssues,
  artifactDateWindowShape,
} from "@/lib/validators/artifact-date-window";
import {
  ANY_ARTIFACT_STATUS_COUNT,
  anyArtifactStatusEnum,
} from "@/lib/validators/artifact-status";
import type { TreeAnchorFilters } from "../assigned-artifact-tree-anchors";
import { assignedArtifactTreeService } from "../assigned-artifact-tree-service";

const statusElementSchema = z.string().trim().pipe(anyArtifactStatusEnum);

export const MAX_PROJECT_FILTER_VALUES = 100;

const priorityElementSchema = z
  .string()
  .trim()
  .pipe(z.enum(PRIORITY_FILTER_VALUES));

const typeElementSchema = z
  .string()
  .trim()
  .pipe(z.enum(ArtifactSubtypeInput))
  .transform(normalizeArtifactSubtype);

const ARTIFACT_SUBTYPE_INPUT_COUNT = Object.keys(ArtifactSubtypeInput).length;

const TYPES_ALIAS_PARAM = "types";
const TAG_IDS_ALIAS_PARAM = "tagIds";

const assignedTreeQuerySchema = z
  .object({
    [ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM]: z.string().trim().uuid(),
    [AssignedArtifactTreeParam.Status]: repeatedQueryArray(
      statusElementSchema,
      ANY_ARTIFACT_STATUS_COUNT
    ),
    ...artifactDateWindowShape,
    [AssignedArtifactTreeParam.HideCompletedItems]: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    [AssignedArtifactTreeParam.FavoritesOnly]: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    [AssignedArtifactTreeParam.ProjectId]: repeatedQueryArray(
      z.uuid(),
      MAX_PROJECT_FILTER_VALUES
    ),
    [AssignedArtifactTreeParam.TagId]: repeatedQueryArray(
      z.uuid(),
      ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS
    ),
    [AssignedArtifactTreeParam.Priority]: repeatedQueryArray(
      priorityElementSchema,
      PRIORITY_FILTER_VALUES.length
    ),
    [AssignedArtifactTreeParam.Type]: repeatedQueryArray(
      typeElementSchema,
      ARTIFACT_SUBTYPE_INPUT_COUNT
    ),
    [TYPES_ALIAS_PARAM]: repeatedQueryArray(
      typeElementSchema,
      ARTIFACT_SUBTYPE_INPUT_COUNT
    ),
    [TAG_IDS_ALIAS_PARAM]: repeatedQueryArray(
      z.uuid(),
      ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS
    ),
    [AssignedArtifactTreeParam.Search]: z
      .string()
      .trim()
      .transform((value) => (value === "" ? undefined : value))
      .optional(),
    [AssignedArtifactTreeParam.Limit]: z.coerce
      .number()
      .int()
      .transform((value) =>
        Math.min(Math.max(1, value), PROJECT_TREE_MAX_ROOT_LIMIT)
      )
      .optional(),
    [AssignedArtifactTreeParam.GroupBy]: z.enum(ArtifactGroupByMode).optional(),
    [AssignedArtifactTreeParam.SortBy]: z.enum(AssignedTreeSortKey).optional(),
    [AssignedArtifactTreeParam.SortDir]: z
      .enum(AssignedTreeSortDirection)
      .optional(),
    [AssignedArtifactTreeParam.PageIndex]: z.coerce
      .number()
      .int()
      .min(0)
      .optional(),
    [AssignedArtifactTreeParam.Offset]: z.coerce
      .number()
      .int()
      .transform((value) => Math.max(0, value))
      .optional(),
  })
  .strict()
  .superRefine((query, ctx) => {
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
    if (query.limit === undefined && isGrouped) {
      ctx.addIssue({
        code: "custom",
        message: "groupBy requires limit, which selects a paged read",
        path: ["groupBy"],
      });
    }
    if (query.sortDir !== undefined && query.sortBy === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "sortDir requires sortBy, which names the column it orders",
        path: ["sortDir"],
      });
    }
    if (query.limit === undefined && query.sortBy !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "sortBy requires limit, which selects the ordered read",
        path: ["sortBy"],
      });
    }
    addArtifactDateWindowIssues(query, ctx);
  });

export const GET = withAnyAuth<
  AssignedArtifactTreeResponse,
  "/artifacts/assigned-tree"
>(async (auth, request) => {
  const { user } = auth;
  const { params, errorResponse: invalidParams } = parseQueryParams(
    request,
    assignedTreeQuerySchema
  );
  if (invalidParams) {
    return invalidParams;
  }

  const filters = {
    favoritesOnly: params.favoritesOnly,
    dateWindow: resolveArtifactDateWindow(params),
    hideCompletedItems: params.hideCompletedItems,
    priority: params.priority,
    projectIds: params.projectId,
    search: params.search,
    status: params.status,
    subtypes: mergeAliasedValues(
      params[AssignedArtifactTreeParam.Type],
      params[TYPES_ALIAS_PARAM]
    ),
    tagIds: mergeAliasedValues(params.tagId, params[TAG_IDS_ALIAS_PARAM]),
  };

  try {
    const tree = await resolveManuallyOrderedTree(params, filters, user);
    return successResponse(tree);
  } catch (error) {
    return errorResponse("Failed to fetch assigned artifact tree", error);
  }
});

async function resolveManuallyOrderedTree(
  params: AssignedTreeQuery,
  filters: TreeAnchorFilters,
  user: { id: string; organizationId: string; clerkId?: string | null }
): Promise<AssignedArtifactTreeResponse> {
  const assigneeId = params[ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM];
  const sort = resolveSort(params);
  const ordering = requiresSectionOrdering(params)
    ? await resolveArtifactSectionOrdering({
        clerkUserId: user.clerkId,
        userId: user.id,
      })
    : undefined;
  if (params.limit === undefined) {
    return assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
      assigneeId,
      user.organizationId,
      user.id,
      filters
    );
  }
  if (
    params.groupBy === undefined ||
    params.groupBy === ArtifactGroupByMode.None
  ) {
    return assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTreePage(
      assigneeId,
      user.organizationId,
      user.id,
      { limit: params.limit, offset: params.offset ?? 0, sort },
      filters
    );
  }
  if (ordering === undefined) {
    throw new Error("assigned tree: a grouped read needs a section ordering");
  }
  return assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTreeSectionPage(
    assigneeId,
    user.organizationId,
    user.id,
    {
      groupBy: params.groupBy,
      ordering,
      pageIndex: params.pageIndex ?? 0,
      pageSize: params.limit,
      sort,
    },
    filters
  );
}

type AssignedTreeQuery = z.infer<typeof assignedTreeQuerySchema>;

function resolveSort(params: AssignedTreeQuery): AssignedTreeSort | undefined {
  if (params.sortBy === undefined) {
    return undefined;
  }
  return {
    key: params.sortBy,
    direction: params.sortDir ?? AssignedTreeSortDirection.Asc,
  };
}

function requiresSectionOrdering(params: AssignedTreeQuery): boolean {
  return (
    params.groupBy !== undefined && params.groupBy !== ArtifactGroupByMode.None
  );
}

function mergeAliasedValues<T>(
  canonical: T[] | undefined,
  alias: T[] | undefined
): T[] | undefined {
  if (canonical === undefined && alias === undefined) {
    return undefined;
  }
  return [...new Set([...(canonical ?? []), ...(alias ?? [])])];
}
