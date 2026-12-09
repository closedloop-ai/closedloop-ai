import type { GitHubIssueSyncStatus } from "@repo/api/src/types/github-issue-sync";
import { waitUntil } from "@vercel/functions";
import { requireOrgAdmin } from "@/lib/auth/org-admin";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { githubIssueSyncService } from "../service";
import { githubIssueSyncWorker } from "../worker";

export const POST = withAnyAuth<GitHubIssueSyncStatus>(
  async ({ user, clerkOrgId, clerkUserId }) => {
    try {
      const denied = await requireOrgAdmin(clerkOrgId, clerkUserId);
      if (denied) {
        return denied;
      }
      const result = await githubIssueSyncService.retry(user.organizationId);
      waitUntil(githubIssueSyncWorker.run(user.organizationId));
      return successResponse(result);
    } catch (error) {
      return errorResponse("Unable to retry GitHub issue sync", error);
    }
  }
);
