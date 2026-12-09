import type { AgentSessionStateUpdateResponse } from "@repo/api/src/types/agent-session";
import { AgentSessionStateActionRemoval } from "@repo/api/src/types/agent-session-state-action-removal";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { goneResponse } from "@/lib/route-utils";

export const PATCH = withAnyAuth<
  AgentSessionStateUpdateResponse,
  "/agent-sessions/[id]/state"
>(async () =>
  goneResponse(AgentSessionStateActionRemoval.Message, {
    code: AgentSessionStateActionRemoval.Code,
  })
);
