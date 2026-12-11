import { githubIssueSyncRecoveryService } from "@/app/integrations/github/issue-sync/recovery-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { errorResponse, successResponse } from "@/lib/route-utils";

export function createGitHubIssueReconcileCronHandler() {
  return async (request: Request): Promise<Response> => {
    const denied = validateCronSecret(request, "[reconcile-github-issues]");
    if (denied) {
      return denied;
    }
    try {
      return successResponse(await githubIssueSyncRecoveryService.run());
    } catch (error) {
      return errorResponse("Unable to reconcile GitHub issues", error);
    }
  };
}
