import {
  BrowserSessionErrorCode,
  type BrowserSessionRevokeResponse,
} from "@repo/api/src/types/browser-session";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { browserSessionService } from "../../browser-session-service";

const CLERK_SESSION_ID_PATTERN = /^sess_[A-Za-z0-9]{20,64}$/;

export const DELETE = withAnyAuth<
  BrowserSessionRevokeResponse,
  "/settings/browser-sessions/[sessionId]"
>(async ({ clerkUserId, clerkSessionId, authMethod }, _request, params) => {
  if (authMethod === "api_key") {
    return forbiddenResponse();
  }

  const { sessionId } = await params;
  if (!(sessionId && CLERK_SESSION_ID_PATTERN.test(sessionId))) {
    return notFoundResponse("Session", {
      code: BrowserSessionErrorCode.SessionNotFound,
    });
  }

  try {
    const outcome = await browserSessionService.revoke({
      clerkUserId,
      clerkSessionId,
      sessionId,
    });

    if (!outcome.ok) {
      if (outcome.error === Status.Conflict) {
        return conflictResponse(
          "The current session cannot be revoked here. Use sign out.",
          { code: BrowserSessionErrorCode.CurrentSessionNotRevocable }
        );
      }
      return notFoundResponse("Session", {
        code: BrowserSessionErrorCode.SessionNotFound,
      });
    }

    return successResponse({ revoked: true as const });
  } catch (error) {
    return errorResponse("Failed to revoke browser session", error, 503, {
      code: BrowserSessionErrorCode.ProviderUnavailable,
    });
  }
});
