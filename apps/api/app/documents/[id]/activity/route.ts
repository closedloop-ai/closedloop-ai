import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import { ARTIFACT_ACTIVITY_FEED_MAX_LIMIT } from "@repo/api/src/types/artifact-activity-feed";
import { artifactActivityFeedService } from "@/app/documents/artifact-activity-feed-service";
import { documentService } from "@/app/documents/document-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<ArtifactActivityFeedResult, "/documents/[id]">(
  async ({ user }, request, params) => {
    try {
      const { id } = await params;
      const resolvedId = await resolveDocumentId(id, user.organizationId);
      if (!resolvedId) {
        return notFoundResponse("Artifact");
      }

      // The resolver's UUID branch accepts any in-org artifact, so the
      // document type is checked here, on every page.
      const isDocument = await documentService.existsById(
        resolvedId,
        user.organizationId
      );
      if (!isDocument) {
        return notFoundResponse("Artifact");
      }

      const searchParams = request.nextUrl.searchParams;
      const cursor = searchParams.get("cursor");
      const limitParam = searchParams.get("limit");
      let limit: number | undefined;
      if (limitParam !== null) {
        const parsed = Number(limitParam);
        if (
          !Number.isInteger(parsed) ||
          parsed < 1 ||
          parsed > ARTIFACT_ACTIVITY_FEED_MAX_LIMIT
        ) {
          return badRequestResponse(
            `limit must be an integer between 1 and ${ARTIFACT_ACTIVITY_FEED_MAX_LIMIT}`
          );
        }
        limit = parsed;
      }

      const feedInput = {
        organizationId: user.organizationId,
        artifactId: resolvedId,
        cursor,
        limit,
      };
      const result =
        await artifactActivityFeedService.listActivityFeedWithComments(
          feedInput
        );

      return successResponse(result);
    } catch (error) {
      return errorResponse("Failed to fetch artifact activity", error);
    }
  }
);
