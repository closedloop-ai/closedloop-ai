import type { AgentSessionListResponse } from "@repo/api/src/types/agent-session";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { ListPageGroups } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { ListQuerySource } from "@repo/api/src/types/list-query-observability";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { Status } from "@repo/api/src/types/result";
import { artifactTagPermissionsForAuth } from "@/app/tags/artifact-tag-projection";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  recordRequestListQueryCounts,
  recordRequestListQuerySource,
} from "@/lib/observability/request-span-attribution";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { teamScopeRefusalResponse } from "@/lib/team-scope-policy";
import { listQueryRefusalMetadata } from "./list-query-param";
import { authorizeAgentSessionTeamScope } from "./route-helpers";
import { agentSessionsService } from "./service";
import {
  respondSessionListKeyset,
  SESSION_LIST_PAGE_MODE_PARAM,
} from "./session-list-keyset-route";
import { sessionCreateReceiptWrite } from "./session-operation-receipt";
import { sessionWriteService } from "./session-write-service";
import {
  agentSessionListQuerySchema,
  sanitizedAgentSessionCreateBodySchema,
} from "./validators";
import type { AgentSessionCreateResponse } from "./write-contract";

export const GET = withAnyAuth<
  AgentSessionListResponse | AgentSessionKeysetListPage | ListPageGroups,
  "/agent-sessions"
>(async (authContext, request) => {
  const { searchParams } = new URL(request.url);
  recordRequestListQuerySource(
    searchParams.has(LIST_QUERY_EXPRESSION_PARAM) ||
      searchParams.has(SESSION_LIST_PAGE_MODE_PARAM)
      ? ListQuerySource.Canonical
      : ListQuerySource.Legacy
  );
  if (searchParams.has(SESSION_LIST_PAGE_MODE_PARAM)) {
    return await respondSessionListKeyset(authContext, request);
  }
  const { user, clerkOrgId, clerkUserId } = authContext;
  const { params, errorResponse } = parseQueryParams(
    request,
    agentSessionListQuerySchema,
    {
      errorMetadata: listQueryRefusalMetadata,
    }
  );
  if (errorResponse) {
    return errorResponse;
  }

  const teamScopeAllowed = await authorizeAgentSessionTeamScope({
    organizationId: user.organizationId,
    userId: user.id,
    clerkOrgId,
    clerkUserId,
    filters: params,
  });
  const teamScopeRefusal = teamScopeRefusalResponse(teamScopeAllowed);
  if (teamScopeRefusal) {
    return teamScopeRefusal;
  }

  const listInput = {
    organizationId: user.organizationId,
    viewerId: user.id,
    clerkUserId,
    filters: params,
    tagPermissions: artifactTagPermissionsForAuth(authContext),
  };
  const response = await agentSessionsService.findSessions(listInput);
  recordRequestListQueryCounts({
    matchedCount: response.total,
    resultCount: response.items.length,
  });

  return successResponse({
    ...response,
    ...(params.componentSlug ? { componentScope: params.componentSlug } : {}),
  });
});

export const POST = withAnyAuth<AgentSessionCreateResponse, "/agent-sessions">(
  withOperationReceipts(
    OperationKind.Create,
    async ({ user, authMethod }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          sanitizedAgentSessionCreateBodySchema
        );
        if (parseError) {
          return parseError;
        }

        const result = await sessionWriteService.createSession(
          {
            organizationId: user.organizationId,
            actorUserId: user.id,
            ...(authMethod === "api_key"
              ? { actorKind: NotificationActorKind.Agent }
              : {}),
            ...body,
          },
          receipts.whenRecording((tx, written) =>
            receipts.record(tx, sessionCreateReceiptWrite(written))
          )
        );
        if (result.ok) {
          return successResponse(withOperationReceipt(result.value, receipts));
        }
        if (result.error === Status.BadRequest) {
          return badRequestResponse(
            "Unknown compute target, project, or owner for this organization"
          );
        }
        return errorResponse("Failed to create agent session", result.error);
      } catch (error) {
        return errorResponse("Failed to create agent session", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
