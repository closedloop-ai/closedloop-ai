import type {
  DesktopAnalyticsAckReason,
  DesktopAnalyticsCaptureResponse,
} from "@repo/api/src/types/desktop-analytics";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { computeTargetsService } from "@/app/compute-targets/service";
import {
  aliasDesktopAnalytics,
  captureDesktopAnalytics,
} from "@/lib/desktop-analytics-capture";
import { handleDesktopAnalyticsEvent } from "@/lib/desktop-analytics-handler";

type DesktopAnalyticsCaptureServiceInput = {
  clerkUserId: string | null;
  computeTargetId: string;
  organizationId: string;
  pluginVersion?: string;
  rawBody: unknown;
  userId: string;
};

export const desktopAnalyticsService = {
  async capture(
    input: DesktopAnalyticsCaptureServiceInput
  ): Promise<
    Result<
      DesktopAnalyticsCaptureResponse,
      StatusCode | DesktopAnalyticsAckReason
    >
  > {
    const target = await computeTargetsService.findOwnedDeviceById(
      input.computeTargetId,
      input.organizationId,
      input.userId
    );
    if (!target) {
      return Result.err(Status.Forbidden);
    }

    const ack = await handleDesktopAnalyticsEvent(
      input.rawBody,
      {
        organizationId: input.organizationId,
        userId: input.userId,
        clerkUserId: input.clerkUserId,
        targetId: input.computeTargetId,
        pluginVersion: input.pluginVersion,
      },
      { alias: aliasDesktopAnalytics, capture: captureDesktopAnalytics }
    );

    if (!ack.accepted) {
      return Result.err(ack.reason);
    }

    return Result.ok({
      captured: true,
      ...(ack.aliased === undefined ? {} : { aliased: ack.aliased }),
    });
  },
};
