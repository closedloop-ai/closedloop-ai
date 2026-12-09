import { artifactSubscriptionSchema } from "@repo/api/src/types/notification-api";
import { z } from "zod";
import {
  badRequestResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../../route-helpers";
import { notificationSettingsService } from "../../settings-service";
export const GET = createNotificationHandler(
  async ({ user }, _request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    const result = await notificationSettingsService.subscription(
      { organizationId: user.organizationId, userId: user.id },
      id.data
    );
    return result ? successResponse(result) : notFoundResponse("Artifact");
  }
);
export const PUT = createNotificationHandler(
  async ({ user }, request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    const parsed = await parseBody(request, artifactSubscriptionSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    return notificationResultResponse(
      await notificationSettingsService.subscribe(
        { organizationId: user.organizationId, userId: user.id },
        id.data,
        parsed.body.level
      )
    );
  }
);
