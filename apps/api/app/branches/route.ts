import type { BranchListResponse } from "@repo/api/src/types/branch";
import {
  type BranchKeysetListPage,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import {
  type ListPageGroups,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { ListQuerySource } from "@repo/api/src/types/list-query-observability";
import { keys } from "@repo/auth/keys";
import {
  branchListCursorKey,
  branchListOffsetRead,
  withBranchListOffsetContinuation,
} from "@repo/lib/branches/branch-list-offset-page";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { listQueryRefusalMetadata } from "@/lib/list-query-param";
import {
  recordRequestListQueryCounts,
  recordRequestListQuerySource,
} from "@/lib/observability/request-span-attribution";
import {
  badRequestResponse,
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  BRANCH_LIST_PAGE_MODE_PARAM,
  respondBranchListKeyset,
} from "./branch-list-keyset-route";
import {
  type BranchListQuery,
  branchListQuerySchema,
} from "./branch-list-query";
import { branchReadService } from "./branch-read-service";
import { resolveBranchStatusOrdering } from "./branch-status-ordering";
import { branchTagPermissionsForAuth } from "./branch-tag-projection";

export const GET = withAnyAuth<
  BranchListResponse | BranchKeysetListPage | ListPageGroups,
  "/branches"
>(
  async (authContext, request) => {
    const { user } = authContext;
    const { searchParams } = new URL(request.url);
    const isKeyset =
      searchParams.get(BRANCH_LIST_PAGE_MODE_PARAM) === ListPageMode.Keyset;
    recordRequestListQuerySource(
      isKeyset || searchParams.has(LIST_QUERY_EXPRESSION_PARAM)
        ? ListQuerySource.Canonical
        : ListQuerySource.Legacy
    );
    if (isKeyset) {
      return await respondBranchListKeyset(authContext, request);
    }
    const { params, errorResponse: parseErrorResponse } = parseQueryParams(
      request,
      branchListQuerySchema,
      { errorMetadata: listQueryRefusalMetadata }
    );
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    try {
      const statusOrdering = await resolveBranchStatusOrdering({
        userId: user.id,
        clerkUserId: user.clerkId,
      });
      const query = params as BranchListQuery;
      const continuation =
        query.pageMode === BranchListPageMode.Server
          ? await branchListOffsetRead(
              query,
              [user.organizationId, user.id, statusOrdering.name],
              await branchListCursorKey(keys().CLERK_SECRET_KEY)
            )
          : undefined;
      if (continuation === null) {
        return badRequestResponse("Invalid Branches continuation cursor");
      }
      const response = await branchReadService.listBranches(
        user.organizationId,
        query.offsetCursor && continuation
          ? {
              ...query,
              offset: continuation.offset,
              evaluationNow: continuation.evaluationNow,
            }
          : query,
        branchTagPermissionsForAuth(authContext),
        statusOrdering
      );
      recordRequestListQueryCounts({
        matchedCount: response.total,
        resultCount: response.items.length,
      });
      return successResponse(
        continuation
          ? await withBranchListOffsetContinuation(
              response,
              continuation,
              query.offsetCursor !== undefined
            )
          : response
      );
    } catch (error) {
      return errorResponse("Failed to fetch branches", error);
    }
  },
  { requiredScopes: ["read"] }
);
