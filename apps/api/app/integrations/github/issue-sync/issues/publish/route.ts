import { gitHubIssuePublishSchema } from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueCreateService } from "../../issue-create-service";
import { scheduleGitHubIssueSync } from "../../schedule";

export const POST = withAnyAuth<unknown>(async ({ user }, request) => {
  try {
    const parsed = await parseBody(request, gitHubIssuePublishSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const result = await githubIssueCreateService.enqueue(
      user.organizationId,
      user.id,
      parsed.body
    );
    if (!result.ok) {
      return result.error === Status.Conflict
        ? conflictResponse("Issue already linked")
        : notFoundResponse("Issue or connected repository");
    }
    scheduleGitHubIssueSync(user.organizationId);
    return successResponse(result.value);
  } catch (error) {
    return errorResponse("Unable to publish GitHub issue", error);
  }
});
