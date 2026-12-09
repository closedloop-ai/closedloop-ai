import {
  type GitHubIssueRelations,
  gitHubIssuePullRequestMutationSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubIssuePullRequestService } from "../../../issue-pull-request-service";
import { githubIssueRelationsService } from "../../../issue-relations-service";
import { scheduleGitHubIssueSync } from "../../../schedule";

export const GET = withAnyAuth<
  GitHubIssueRelations,
  "/integrations/github/issue-sync/issues/[id]/pull-requests"
>(async ({ user }, _request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub issue");
    }
    const result = await githubIssueRelationsService.read(
      user.organizationId,
      id
    );
    return result ? successResponse(result) : notFoundResponse("GitHub issue");
  } catch (error) {
    return errorResponse("Unable to read issue relationships", error);
  }
});
export const POST = withAnyAuth<
  boolean,
  "/integrations/github/issue-sync/issues/[id]/pull-requests"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub issue");
    }
    const parsed = await parseBody(
      request,
      gitHubIssuePullRequestMutationSchema
    );
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const result = await githubIssuePullRequestService.enqueue(
      user.organizationId,
      user.id,
      id,
      parsed.body
    );
    if (!result.ok) {
      return result.error === Status.Forbidden
        ? forbiddenResponse()
        : notFoundResponse("GitHub issue or pull request");
    }
    scheduleGitHubIssueSync(user.organizationId);
    return successResponse(result.value);
  } catch (error) {
    return errorResponse("Unable to update issue pull request", error);
  }
});
