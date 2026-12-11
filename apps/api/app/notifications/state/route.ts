import { notificationBulkStateSchema } from "@repo/api/src/types/notification-api";
import { parseBody } from "@/lib/route-utils";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../route-helpers";
import { notificationStateService } from "../state-service";
export const PATCH = createNotificationHandler(async ({ user }, request) => {
  const parsed = await parseBody(request, notificationBulkStateSchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return notificationResultResponse(
    await notificationStateService.mutate(
      { organizationId: user.organizationId, userId: user.id },
      parsed.body
    )
  );
});
