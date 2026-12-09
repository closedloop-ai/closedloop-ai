import {
  notificationStateSchema,
  notificationUnreadCountQuerySchema,
} from "@repo/api/src/types/notification-api";
import { z } from "zod";
import {
  badRequestResponse,
  notFoundResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { notificationReadService } from "../read-service";
import {
  createNotificationHandler,
  notificationResultResponse,
} from "../route-helpers";
import { notificationStateService } from "../state-service";

export const GET = createNotificationHandler(
  async ({ user }, request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    const parsed = parseQueryParams(
      request,
      notificationUnreadCountQuerySchema
    );
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const row = await notificationReadService.get(
      { organizationId: user.organizationId, userId: user.id },
      id.data,
      parsed.params.type
    );
    return row ? successResponse(row) : notFoundResponse("Notification");
  }
);
export const PATCH = createNotificationHandler(
  async ({ user }, request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    const parsed = await parseBody(request, notificationStateSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    return notificationResultResponse(
      await notificationStateService.mutate(
        { organizationId: user.organizationId, userId: user.id },
        { ...parsed.body, target: { ids: [id.data] } }
      )
    );
  }
);
export const DELETE = createNotificationHandler(
  async ({ user }, _request, params) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) {
      return badRequestResponse("Invalid request");
    }
    return notificationResultResponse(
      await notificationStateService.remove(
        { organizationId: user.organizationId, userId: user.id },
        id.data
      )
    );
  }
);
