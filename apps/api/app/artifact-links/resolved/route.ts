import {
  type ArtifactLinkPage,
  type ArtifactLinkWithEndpoints,
  buildArtifactLinkContinuationHeaders,
  LinkQueryMode,
} from "@repo/api/src/types/artifact";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveArtifactIdentifier } from "@/lib/identifier-utils";
import {
  errorResponse,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { windowForCursor } from "../resolved-page";
import { artifactLinksService } from "../service";
import { findResolvedArtifactLinksQueryValidator } from "../validators";

export const GET = withAnyAuth<
  ArtifactLinkWithEndpoints[] | ArtifactLinkPage,
  "/artifact-links/resolved"
>(async ({ user }, request) => {
  try {
    const { params, errorResponse: parseError } = parseQueryParams(
      request,
      findResolvedArtifactLinksQueryValidator
    );
    if (parseError) {
      return parseError;
    }

    const {
      artifactId,
      linkType,
      direction,
      mode,
      maxDepth,
      paginated,
      cursor,
      snapshotId,
      branchMeasurements,
    } = params;

    const resolvedArtifactId = await resolveArtifactIdentifier(
      artifactId,
      user.organizationId
    );
    if (!resolvedArtifactId) {
      return notFoundResponse("Artifact");
    }

    const window = windowForCursor(cursor, snapshotId);

    const page =
      mode === LinkQueryMode.Tree
        ? await artifactLinksService.findResolvedLinkTreePage(
            user.organizationId,
            resolvedArtifactId,
            direction,
            maxDepth,
            window,
            linkType
          )
        : await artifactLinksService.findResolvedLinksPage(
            user.organizationId,
            resolvedArtifactId,
            direction,
            window,
            linkType,
            { branchMeasurements }
          );

    if (paginated) {
      return successResponse(page);
    }
    return successResponse<ArtifactLinkWithEndpoints[] | ArtifactLinkPage>(
      page.items,
      {
        headers: buildArtifactLinkContinuationHeaders(
          page.nextCursor,
          page.snapshotId
        ),
      }
    );
  } catch (error) {
    return errorResponse("Failed to fetch resolved artifact links", error);
  }
});
