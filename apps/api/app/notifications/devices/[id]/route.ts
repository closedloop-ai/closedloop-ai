import { z } from "zod";
import { badRequestResponse } from "@/lib/route-utils";
import { notificationDeviceService } from "../../device-service";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../../route-helpers";
export const DELETE = createNotificationHandler(
  async ({ user }, _request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    return notificationResultResponse(
      await notificationDeviceService.revoke(
        { organizationId: user.organizationId, userId: user.id },
        id.data
      )
    );
  }
);
