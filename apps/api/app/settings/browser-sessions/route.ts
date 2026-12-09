import {
  BrowserSessionErrorCode,
  type BrowserSessionListResponse,
} from "@repo/api/src/types/browser-session";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  forbiddenResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { pageBoundValidator } from "@/lib/validators/pagination";
import { browserSessionService } from "../browser-session-service";

const listQueryValidator = z
  .object({
    limit: pageBoundValidator,
    offset: pageBoundValidator,
  })
  .strict();

export const GET = withAnyAuth<
  BrowserSessionListResponse,
  "/settings/browser-sessions"
>(async ({ clerkUserId, clerkSessionId, authMethod }, request) => {
  if (authMethod === "api_key") {
    return forbiddenResponse();
  }

  const { params, errorResponse: parseError } = parseQueryParams(
    request,
    listQueryValidator
  );
  if (parseError) {
    return parseError;
  }

  try {
    const page = await browserSessionService.list({
      clerkUserId,
      clerkSessionId,
      limit: params.limit,
      offset: params.offset,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });
    return successResponse(page);
  } catch (error) {
    return errorResponse("Failed to list browser sessions", error, 503, {
      code: BrowserSessionErrorCode.ProviderUnavailable,
    });
  }
});
