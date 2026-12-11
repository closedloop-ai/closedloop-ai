import { type Result, Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type { AuthenticatedHandler } from "@/lib/auth/with-auth";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";

export function createNotificationHandler<T>(handler: AuthenticatedHandler<T>) {
  return withAnyAuth<T>(handler);
}

export function notificationResultResponse<T>(result: Result<T>) {
  if (result.ok) {
    return successResponse(result.value);
  }
  switch (result.error) {
    case Status.NotFound:
      return notFoundResponse("Notification");
    case Status.BadRequest:
      return badRequestResponse("Invalid request");
    case Status.Forbidden:
      return forbiddenResponse();
    default:
      return errorResponse(
        "Unable to process request",
        new Error(String(result.error))
      );
  }
}
