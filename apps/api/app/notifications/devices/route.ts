import { notificationDeviceSchema } from "@repo/api/src/types/notification-api";
import { parseBody, successResponse } from "@/lib/route-utils";
import { notificationDeviceService } from "../device-service";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../route-helpers";
export const GET = createNotificationHandler(async ({ user }) =>
  successResponse(
    await notificationDeviceService.list({
      organizationId: user.organizationId,
      userId: user.id,
    })
  )
);
export const PUT = createNotificationHandler(async ({ user }, request) => {
  const parsed = await parseBody(request, notificationDeviceSchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return notificationResultResponse(
    await notificationDeviceService.register(
      { organizationId: user.organizationId, userId: user.id },
      parsed.body
    )
  );
});
