import "server-only";

import { analytics } from "@repo/analytics/server";
import type { Priority } from "@repo/api/src/types/common";
import type {
  ArtifactPriorityCommitResult,
  ArtifactPriorityEditSurface,
} from "@repo/api/src/types/priority-contract";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";

export const ARTIFACT_PRIORITY_CHANGED_EVENT = "artifact_priority_changed";

export type ArtifactPriorityChangeAnalyticsInput = {
  organizationId: string;
  userId: string;
  surface: ArtifactPriorityEditSurface;
  result: ArtifactPriorityCommitResult;
  from?: Priority | null;
  to: Priority | null;
  artifactCount: number;
};

export function captureArtifactPriorityChangeAnalytics(
  input: ArtifactPriorityChangeAnalyticsInput
): void {
  waitUntil(emitArtifactPriorityChangeAnalytics(input));
}

async function emitArtifactPriorityChangeAnalytics(
  input: ArtifactPriorityChangeAnalyticsInput
): Promise<void> {
  try {
    await analytics.captureImmediate({
      distinctId: input.userId,
      event: ARTIFACT_PRIORITY_CHANGED_EVENT,
      properties: {
        organizationId: input.organizationId,
        surface: input.surface,
        result: input.result,
        ...(input.from === undefined ? {} : { from: input.from }),
        to: input.to,
        artifactCount: input.artifactCount,
      },
    });
  } catch (error) {
    log.error("Failed to capture artifact priority change analytics", {
      organizationId: input.organizationId,
      surface: input.surface,
      error: parseError(error),
    });
  }
}
