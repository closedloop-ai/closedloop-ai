import type { GitHubClerkLinkClientFailureResponse } from "@repo/api/src/types/github";
import { recordClerkLinkClientFailure } from "@/app/integrations/github/clerk-link-service";
import { reportGitHubClerkLinkClientFailureValidator } from "@/app/integrations/github/validators";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { parseBody, successResponse } from "@/lib/route-utils";

export const POST = withAnyAuth<
  GitHubClerkLinkClientFailureResponse,
  "/integrations/github/clerk-link/client-failure"
>(async ({ user }, request) => {
  const { body, errorResponse } = await parseBody(
    request,
    reportGitHubClerkLinkClientFailureValidator
  );
  if (errorResponse) {
    return errorResponse;
  }
  recordClerkLinkClientFailure({
    apiErrorCode: body.apiErrorCode,
    apiErrorStatus: body.apiErrorStatus,
    clerkErrorCode: body.clerkErrorCode,
    organizationId: user.organizationId,
    stage: body.stage,
    userId: user.id,
  });
  return successResponse({ recorded: true });
});
