import type { DesktopTelemetryReceiveResponse } from "@repo/api/src/types/desktop-telemetry";
import {
  DESKTOP_PLUGIN_VERSION_HEADER,
  DesktopWriteLaneRestErrorCode,
} from "@repo/api/src/types/desktop-write-lane";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  successResponse,
} from "@/lib/route-utils";
import { readBoundedJsonBody, requireComputeTargetId } from "../route-helpers";
import { desktopTelemetryService } from "./service";

const DESKTOP_TELEMETRY_REQUEST_MAX_BYTES = 262_144;

export const maxDuration = 15;

export const POST = withAnyAuth<
  DesktopTelemetryReceiveResponse,
  "/desktop/telemetry"
>(async ({ user, clerkUserId }, request) => {
  const { computeTargetId, response: targetResponse } =
    requireComputeTargetId(request);
  if (targetResponse) {
    return targetResponse;
  }

  const { rawBody, response } = await readBoundedJsonBody(
    request,
    DESKTOP_TELEMETRY_REQUEST_MAX_BYTES
  );
  if (response) {
    return response;
  }

  try {
    const result = await desktopTelemetryService.receive({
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
    if (result.error === Status.Forbidden) {
      return forbiddenResponse({
        code: DesktopWriteLaneRestErrorCode.TargetNotOwned,
      });
    }
    return badRequestResponse("Invalid desktop telemetry payload", {
      code: DesktopWriteLaneRestErrorCode.ValidationFailed,
    });
  } catch (error) {
    return errorResponse("Failed to receive desktop telemetry", error, 500, {
      code: DesktopWriteLaneRestErrorCode.InternalError,
    });
  }
});
