import { notificationUnreadCountQuerySchema } from "@repo/api/src/types/notification-api";
import { parseQueryParams, successResponse } from "@/lib/route-utils";
import { notificationReadService } from "../read-service";
import { createNotificationHandler } from "../route-helpers";

export const GET = createNotificationHandler(async ({ user }, request) => {
  const parsed = parseQueryParams(request, notificationUnreadCountQuerySchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return successResponse({
    count: await notificationReadService.unreadCount(
      {
        organizationId: user.organizationId,
        userId: user.id,
      },
      parsed.params.type
    ),
  });
});
