import type { GitHubSyncQueued } from "@repo/api/src/types/github-issue-metadata";
import { gitHubIssueMetadataCommandSchema } from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueMetadataService } from "../../../issue-metadata-service";
import { scheduleGitHubIssueSync } from "../../../schedule";

export const POST = withAnyAuth<
  GitHubSyncQueued,
  "/integrations/github/issue-sync/issues/[id]/metadata"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    const parsed = await parseBody(request, gitHubIssueMetadataCommandSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    if (parsed.body.artifactId !== id) {
      return badRequestResponse("Invalid GitHub issue");
    }
    const result = await githubIssueMetadataService.enqueueCommand(
      user.organizationId,
      user.id,
      parsed.body
    );
    if (!result.ok) {
      return result.error === Status.Forbidden
        ? forbiddenResponse()
        : badRequestResponse("Invalid issue command");
    }
    scheduleGitHubIssueSync(user.organizationId);
    return successResponse(result.value);
  } catch (error) {
    return errorResponse("Unable to update GitHub issue metadata", error);
  }
});
