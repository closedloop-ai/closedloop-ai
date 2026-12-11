import {
  notificationPreferenceQuerySchema,
  notificationPreferenceSchema,
} from "@repo/api/src/types/notification-api";
import {
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../route-helpers";
import { notificationSettingsService } from "../settings-service";
export const GET = createNotificationHandler(async ({ user }, request) => {
  const parsed = parseQueryParams(request, notificationPreferenceQuerySchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return successResponse(
    await notificationSettingsService.preferences(
      { organizationId: user.organizationId, userId: user.id },
      parsed.params.projectId
    )
  );
});
export const PUT = createNotificationHandler(async ({ user }, request) => {
  const parsed = await parseBody(request, notificationPreferenceSchema);
  if (parsed.errorResponse) {
    return parsed.errorResponse;
  }
  return notificationResultResponse(
    await notificationSettingsService.setPreference(
      { organizationId: user.organizationId, userId: user.id },
      parsed.body
    )
  );
});
