import type { CustomFieldReferenceSearchResponse } from "@repo/api/src/types/custom-field";
import { searchArtifactTargets } from "@/app/custom-fields/reference-search-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveArtifactIdentifier } from "@/lib/identifier-utils";
import {
  errorResponse,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { findArtifactLinkCandidatesQueryValidator } from "../validators";

export const GET = withAnyAuth<
  CustomFieldReferenceSearchResponse,
  "/artifact-links/candidates"
>(async ({ user }, request) => {
  try {
    const { params, errorResponse: parseError } = parseQueryParams(
      request,
      findArtifactLinkCandidatesQueryValidator
    );
    if (parseError) {
      return parseError;
    }

    const resolvedArtifactId = await resolveArtifactIdentifier(
      params.artifactId,
      user.organizationId
    );
    if (!resolvedArtifactId) {
      return notFoundResponse("Artifact");
    }

    return successResponse(
      await searchArtifactTargets({
        organizationId: user.organizationId,
        scopeWhere: null,
        query: params.query,
        limit: params.limit,
        excludeEntityId: resolvedArtifactId,
      })
    );
  } catch (error) {
    return errorResponse("Failed to search artifact link candidates", error);
  }
});
