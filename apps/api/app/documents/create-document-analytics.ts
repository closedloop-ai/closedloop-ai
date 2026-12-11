import "server-only";

import { analytics } from "@repo/analytics/server";
import type { Document } from "@repo/api/src/types/document";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import type { AuthContext } from "@/lib/auth/with-auth";

export const DOCUMENTS_API_ARTIFACT_CREATED_EVENT =
  "documents_api_artifact_created";

type CreatedArtifactAnalyticsFact = Pick<Document, "organizationId" | "type">;

export function captureCommittedArtifactCreate(
  document: CreatedArtifactAnalyticsFact,
  userId: string,
  authMethod: AuthContext["authMethod"]
): void {
  try {
    waitUntil(emitCommittedArtifactCreate(document, userId, authMethod));
  } catch (error) {
    reportFailure(document, error);
  }
}

async function emitCommittedArtifactCreate(
  document: CreatedArtifactAnalyticsFact,
  userId: string,
  authMethod: AuthContext["authMethod"]
): Promise<void> {
  try {
    await analytics.captureImmediate({
      distinctId: userId,
      event: DOCUMENTS_API_ARTIFACT_CREATED_EVENT,
      properties: {
        organizationId: document.organizationId,
        artifactType: document.type,
        authMethod,
      },
    });
  } catch (error) {
    reportFailure(document, error);
  }
}

function reportFailure(
  document: CreatedArtifactAnalyticsFact,
  error: unknown
): void {
  log.error("Failed to capture artifact create analytics", {
    organizationId: document.organizationId,
    artifactType: document.type,
    error: parseError(error),
  });
}
