import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  type IdRouteParams,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { agentSessionsService } from "../../service";
import { agentSessionEventsPageQuerySchema } from "../../validators";

export const GET = withAnyAuth<
  AgentSessionEventsPage,
  "/agent-sessions/[id]/events"
>(async ({ user }, request, params) => {
  const { id } = (await params) as Awaited<IdRouteParams["params"]>;
  if (!isUuid(id)) {
    return notFoundResponse("Agent session");
  }
  const { params: query, errorResponse } = parseQueryParams(
    request,
    agentSessionEventsPageQuerySchema
  );
  if (errorResponse) {
    return errorResponse;
  }

  const page = await agentSessionsService.findSessionEventsPage({
    ...query,
    id,
    organizationId: user.organizationId,
  });

  if (!page) {
    return notFoundResponse("Agent session");
  }

  return successResponse(page);
});
