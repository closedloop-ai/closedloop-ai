import type { BranchKeysetListPage } from "@repo/api/src/types/branch-list-contract";
import { ListPageView } from "@repo/api/src/types/list-page-contract";
import type { NextRequest } from "next/server";
import type { AuthContext } from "@/lib/auth/with-auth";
import type { ListReadRefused } from "@/lib/list-compiler/run-list-page";
import { listQueryRefusalMetadata } from "@/lib/list-query-param";
import { recordRequestListQueryCounts } from "@/lib/observability/request-span-attribution";
import {
  badRequestResponse,
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  type BranchListKeysetInput,
  readBranchListKeyset,
  readBranchListKeysetGroups,
} from "./branch-list-keyset-read";
import { branchKeysetQuerySchema } from "./branch-list-keyset-validators";
import { resolveBranchStatusOrdering } from "./branch-status-ordering";
import { branchTagPermissionsForAuth } from "./branch-tag-projection";

export const BRANCH_LIST_PAGE_MODE_PARAM = "pageMode";

export async function respondBranchListKeyset(
  auth: AuthContext,
  request: NextRequest
) {
  const { params, errorResponse: parseErrorResponse } = parseQueryParams(
    request,
    branchKeysetQuerySchema,
    { errorMetadata: listQueryRefusalMetadata }
  );
  if (parseErrorResponse) {
    return parseErrorResponse;
  }
  try {
    const statusOrdering = await resolveBranchStatusOrdering({
      userId: auth.user.id,
      clerkUserId: auth.user.clerkId,
    });
    const input: BranchListKeysetInput = {
      organizationId: auth.user.organizationId,
      viewerId: auth.user.id,
      tagPermissions: branchTagPermissionsForAuth(auth),
    };
    if (params.view === ListPageView.Groups) {
      const groups = await readBranchListKeysetGroups(
        params,
        input,
        statusOrdering
      );
      return groups.ok ? successResponse(groups.body) : refusal(groups.refused);
    }
    const result = await readBranchListKeyset(params, input, statusOrdering);
    if (!result.ok) {
      return refusal(result.refused);
    }
    const page: BranchKeysetListPage = result.body;
    if (page.total !== undefined) {
      recordRequestListQueryCounts({
        matchedCount: page.total,
        resultCount: page.items.length,
      });
    }
    return successResponse(page);
  } catch (error) {
    return errorResponse("Failed to fetch branches", error);
  }
}

function refusal(refused: ListReadRefused) {
  return badRequestResponse(`list page refused (${refused.code})`, {
    code: refused.code,
    details: refused.details,
  });
}
