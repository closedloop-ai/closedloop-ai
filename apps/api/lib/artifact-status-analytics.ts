import "server-only";

import { analytics } from "@repo/analytics/server";
import type { ArtifactStatusCommitResult } from "@repo/api/src/types/artifact-activity";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";

export const ARTIFACT_STATUS_CHANGED_EVENT = "artifact_status_changed";

export type ArtifactStatusChangeAnalyticsInput = {
  organizationId: string;
  userId: string;
  surface: ArtifactStatusEditSurface;
  result: ArtifactStatusCommitResult;
  from: string | null | undefined;
  to: string;
  artifactCount: number;
};

export function captureArtifactStatusChangeAnalytics(
  input: ArtifactStatusChangeAnalyticsInput
): void {
  waitUntil(emitArtifactStatusChangeAnalytics(input));
}

async function emitArtifactStatusChangeAnalytics(
  input: ArtifactStatusChangeAnalyticsInput
): Promise<void> {
  try {
    await analytics.captureImmediate({
      distinctId: input.userId,
      event: ARTIFACT_STATUS_CHANGED_EVENT,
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
    log.error("Failed to capture artifact status change analytics", {
      organizationId: input.organizationId,
      surface: input.surface,
      error: parseError(error),
    });
  }
}
