import {
  DesktopAnalyticsAckReason,
  type DesktopAnalyticsCaptureResponse,
} from "@repo/api/src/types/desktop-analytics";
import {
  DESKTOP_PLUGIN_VERSION_HEADER,
  DesktopAnalyticsRestErrorCode,
} from "@repo/api/src/types/desktop-write-lane";
import { Status } from "@repo/api/src/types/result";
import type { NextRequest } from "next/server";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { captureDesktopAnalytics } from "@/lib/desktop-analytics-capture";
import { handleDesktopAnalyticsPreAuthEvent } from "@/lib/desktop-analytics-handler";
import { FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS } from "@/lib/fixed-window-rate-limiter";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  successResponse,
} from "@/lib/route-utils";
import {
  rateLimitedResponse,
  readBoundedJsonBody,
  requireComputeTargetId,
} from "../route-helpers";
import { desktopAnalyticsService } from "./service";

const DESKTOP_ANALYTICS_REQUEST_MAX_BYTES = 32_768;

export const maxDuration = 15;

async function preAuthPost(request: Request): Promise<Response> {
  const { rawBody, response } = await readBoundedJsonBody(
    request,
    DESKTOP_ANALYTICS_REQUEST_MAX_BYTES
  );
  if (response) {
    return response;
  }

  try {
    const ack = await handleDesktopAnalyticsPreAuthEvent(rawBody, {
      capture: captureDesktopAnalytics,
    });
    if (ack.accepted) {
      return successResponse({ captured: true });
    }
    if (ack.reason === DesktopAnalyticsAckReason.RateLimited) {
      return rateLimitedResponse(
        DesktopAnalyticsRestErrorCode.RateLimited,
        FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS
      );
    }
    if (ack.reason === DesktopAnalyticsAckReason.ValidationFailed) {
      return badRequestResponse("Invalid desktop analytics payload", {
        code: DesktopAnalyticsRestErrorCode.ValidationFailed,
      });
    }
    return errorResponse(
      "Failed to capture desktop analytics",
      ack.reason,
      500,
      { code: DesktopAnalyticsRestErrorCode.CaptureFailed }
    );
  } catch (error) {
    return errorResponse("Failed to capture desktop analytics", error, 500, {
      code: DesktopAnalyticsRestErrorCode.InternalError,
    });
  }
}

const authenticatedPost = withAnyAuth<
  DesktopAnalyticsCaptureResponse,
  "/desktop/analytics"
>(async ({ user, clerkUserId }, request) => {
  const { computeTargetId, response: targetResponse } =
    requireComputeTargetId(request);
  if (targetResponse) {
    return targetResponse;
  }

  const { rawBody, response } = await readBoundedJsonBody(
    request,
    DESKTOP_ANALYTICS_REQUEST_MAX_BYTES
  );
  if (response) {
    return response;
  }

  try {
    const result = await desktopAnalyticsService.capture({
      clerkUserId,
      computeTargetId,
      organizationId: user.organizationId,
      pluginVersion:
        request.headers.get(DESKTOP_PLUGIN_VERSION_HEADER) ?? undefined,
      rawBody,
      userId: user.id,
    });

    if (result.ok) {
      return successResponse(result.value);
    }
    if (result.error === DesktopAnalyticsAckReason.ValidationFailed) {
      return badRequestResponse("Invalid desktop analytics payload", {
        code: DesktopAnalyticsRestErrorCode.ValidationFailed,
      });
    }
    if (result.error === Status.Forbidden) {
      return forbiddenResponse({
        code: DesktopAnalyticsRestErrorCode.TargetNotOwned,
      });
    }
    if (result.error === DesktopAnalyticsAckReason.RateLimited) {
      return rateLimitedResponse(
        DesktopAnalyticsRestErrorCode.RateLimited,
        FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS
      );
    }
    return errorResponse(
      "Failed to capture desktop analytics",
      result.error,
      500,
      {
        code: DesktopAnalyticsRestErrorCode.CaptureFailed,
      }
    );
  } catch (error) {
    return errorResponse("Failed to capture desktop analytics", error, 500, {
      code: DesktopAnalyticsRestErrorCode.InternalError,
    });
  }
});

export function POST(
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
): Promise<Response> {
  if (request.headers.get("authorization")) {
    return authenticatedPost(request, context);
  }
  return loggedPreAuthPost(request);
}

const loggedPreAuthPost = withRequestCompleted(preAuthPost);
