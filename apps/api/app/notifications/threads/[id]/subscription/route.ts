import { z } from "zod";
import { badRequestResponse } from "@/lib/route-utils";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../../../route-helpers";
import { notificationSettingsService } from "../../../settings-service";
export const DELETE = createNotificationHandler(
  async ({ user }, _request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    return notificationResultResponse(
      await notificationSettingsService.unsubscribeThread(
        { organizationId: user.organizationId, userId: user.id },
        id.data
      )
    );
  }
);
