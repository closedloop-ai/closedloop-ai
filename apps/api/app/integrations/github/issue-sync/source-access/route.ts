import { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  type GitHubSourceAccessDecision,
  githubSourceAccessRequestSchema,
} from "@repo/api/src/types/github-source-access";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { githubSourceAccessService } from "./service";

export const POST = withAnyAuth<GitHubSourceAccessDecision>(
  async ({ user }, request) => {
    try {
      const parsed = await parseBody(request, githubSourceAccessRequestSchema);
      if (parsed.errorResponse) {
        return parsed.errorResponse;
      }
      return successResponse(
        await githubSourceAccessService.read(user.organizationId, parsed.body)
      );
    } catch (error) {
      return errorResponse("Unable to read GitHub source access", error);
    }
  },
  { requiredScopes: [ApiKeyScope.Read] }
);
