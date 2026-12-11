import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { viewerCanPlaceArtifacts } from "@/app/documents/project-artifact-placement-service-support";
import type { AuthContext } from "@/lib/auth/with-auth";

export async function readListViewerCanPlace(
  auth: AuthContext
): Promise<boolean | undefined> {
  try {
    return await withDb((db) =>
      viewerCanPlaceArtifacts(db, auth.user.organizationId, {
        userId: auth.user.id,
        authMethod: auth.authMethod,
        apiKeyId: auth.apiKeyId,
        desktopSessionId: auth.desktopSessionId,
      })
    );
  } catch (error) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "document_list_viewer_can_place",
      organizationId: auth.user.organizationId,
      error: parseError(error),
      errorClass:
        error instanceof Error ? error.constructor.name : "UnknownError",
    });
    return;
  }
}

function stampViewerCanPlace<Row extends object>(
  rows: readonly Row[],
  viewerCanPlace: boolean | undefined
): (Row & { viewerCanPlace?: boolean })[] {
  if (viewerCanPlace === undefined) {
    return [...rows];
  }
  return rows.map((row) => ({ ...row, viewerCanPlace }));
}

export async function withViewerCanPlace<Row extends object>(
  rows: readonly Row[],
  readViewerCanPlace: () => Promise<boolean | undefined>
): Promise<(Row & { viewerCanPlace?: boolean })[]> {
  if (rows.length === 0) {
    return [];
  }
  return stampViewerCanPlace(rows, await readViewerCanPlace());
}
