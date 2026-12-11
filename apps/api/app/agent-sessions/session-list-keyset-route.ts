import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { ListPageView } from "@repo/api/src/types/list-page-contract";
import type { NextRequest } from "next/server";
import { artifactTagPermissionsForAuth } from "@/app/tags/artifact-tag-projection";
import type { AuthContext } from "@/lib/auth/with-auth";
import type { ListReadRefused } from "@/lib/list-compiler/run-list-page";
import { recordRequestListQueryCounts } from "@/lib/observability/request-span-attribution";
import {
  badRequestResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { teamScopeRefusalResponse } from "@/lib/team-scope-policy";
import { listQueryRefusalMetadata } from "./list-query-param";
import { authorizeAgentSessionTeamScope } from "./route-helpers";
import {
  readSessionListKeyset,
  readSessionListKeysetGroups,
} from "./service/session-list-compiled-read";
import { agentSessionKeysetQuerySchema } from "./session-list-keyset-validators";

export const SESSION_LIST_PAGE_MODE_PARAM = "pageMode";

export async function respondSessionListKeyset(
  auth: AuthContext,
  request: NextRequest
) {
  const { params, errorResponse } = parseQueryParams(
    request,
    agentSessionKeysetQuerySchema,
    { errorMetadata: listQueryRefusalMetadata }
  );
  if (errorResponse) {
    return errorResponse;
  }
  const teamScopeAllowed = await authorizeAgentSessionTeamScope({
    organizationId: auth.user.organizationId,
    userId: auth.user.id,
    clerkOrgId: auth.clerkOrgId,
    clerkUserId: auth.clerkUserId,
    filters: params,
  });
  const teamScopeRefusal = teamScopeRefusalResponse(teamScopeAllowed);
  if (teamScopeRefusal) {
    return teamScopeRefusal;
  }
  const input = {
    organizationId: auth.user.organizationId,
    viewerId: auth.user.id,
    clerkUserId: auth.clerkUserId,
    tagPermissions: artifactTagPermissionsForAuth(auth),
  };
  if (params.view === ListPageView.Groups) {
    const groups = await readSessionListKeysetGroups(params, input);
    return groups.ok ? successResponse(groups.body) : refusal(groups.refused);
  }
  const result = await readSessionListKeyset(params, input);
  if (!result.ok) {
    return refusal(result.refused);
  }
  const page: AgentSessionKeysetListPage = {
    ...result.body,
    ...(params.componentSlug ? { componentScope: params.componentSlug } : {}),
  };
  if (page.total !== undefined) {
    recordRequestListQueryCounts({
      matchedCount: page.total,
      resultCount: page.items.length,
    });
  }
  return successResponse(page);
}

function refusal(refused: ListReadRefused) {
  return badRequestResponse(`list page refused (${refused.code})`, {
    code: refused.code,
    details: refused.details,
  });
}
