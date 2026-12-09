import type { ClaudeCodeTelemetryResponse } from "@repo/api/src/types/claude-code-telemetry";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  type IdRouteParams,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { claudeCodeTelemetryReadService } from "./service";

export const GET = withAnyAuth<
  ClaudeCodeTelemetryResponse,
  "/agent-sessions/[id]/claude-code-telemetry"
>(async ({ user }, _request, params) => {
  const { id } = (await params) as Awaited<IdRouteParams["params"]>;
  if (!isUuid(id)) {
    return notFoundResponse("Agent session");
  }
  const telemetry =
    await claudeCodeTelemetryReadService.findClaudeCodeTelemetry({
      id,
      organizationId: user.organizationId,
    });
  if (!telemetry) {
    return notFoundResponse("Agent session");
  }
  return successResponse(telemetry);
});
