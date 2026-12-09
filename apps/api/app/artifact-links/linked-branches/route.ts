import {
  type ArtifactLinkedBranchesResponse,
  artifactLinkedBranchesQuerySchema,
} from "@repo/api/src/types/artifact-linked-branches";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { artifactLinkedBranchService } from "../linked-branch-service";

export const GET = withAnyAuth<
  ArtifactLinkedBranchesResponse,
  "/artifact-links/linked-branches"
>(async ({ user }, request) => {
  const { params, errorResponse: queryError } = parseQueryParams(
    request,
    artifactLinkedBranchesQuerySchema
  );
  if (queryError) {
    return queryError;
  }
  try {
    const results = await artifactLinkedBranchService.findLinkedBranches(
      user.organizationId,
      params.artifactIds
    );
    return successResponse({ results });
  } catch (error) {
    return errorResponse("Failed to fetch linked branches", error);
  }
});
