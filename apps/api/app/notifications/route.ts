import { notificationListQuerySchema } from "@repo/api/src/types/notification-api";
import { parseQueryParams } from "@/lib/route-utils";
import { notificationReadService } from "./read-service";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "./route-helpers";

export const GET = createNotificationHandler(async ({ user }, request) => {
  const parsed = parseQueryParams(request, notificationListQuerySchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return notificationResultResponse(
    await notificationReadService.list(
      { organizationId: user.organizationId, userId: user.id },
      parsed.params
    )
  );
});
