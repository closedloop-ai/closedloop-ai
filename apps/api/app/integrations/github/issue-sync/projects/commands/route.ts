import type { GitHubSyncQueued } from "@repo/api/src/types/github-issue-metadata";
import { gitHubProjectCommandSchema } from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubProjectMutationService } from "../../project-mutation-service";
import { scheduleGitHubIssueSync } from "../../schedule";

export const POST = withAnyAuth<GitHubSyncQueued>(async ({ user }, request) => {
  try {
    const parsed = await parseBody(request, gitHubProjectCommandSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const result = await githubProjectMutationService.enqueueCommand(
      user.organizationId,
      user.id,
      parsed.body
    );
    if (!result.ok) {
      if (result.error === Status.NotFound) {
        return notFoundResponse("GitHub Project");
      }
      if (result.error === Status.Forbidden) {
        return forbiddenResponse();
      }
      if (result.error === Status.Conflict) {
        return conflictResponse("Project sync conflict");
      }
      return badRequestResponse("Invalid Project command");
    }
    scheduleGitHubIssueSync(user.organizationId);
    return successResponse(result.value);
  } catch (error) {
    return errorResponse("Unable to update GitHub Project", error);
  }
});
