import {
  type GitHubIssueSyncStatus,
  gitHubIssueSyncSettingsSchema,
} from "@repo/api/src/types/github-issue-sync";
import { waitUntil } from "@vercel/functions";
import { requireOrgAdmin } from "@/lib/auth/org-admin";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueSyncService } from "./service";
import { githubIssueSyncWorker } from "./worker";

export const GET = withAnyAuth<GitHubIssueSyncStatus>(async ({ user }) => {
  try {
    return successResponse(
      await githubIssueSyncService.read(user.organizationId)
    );
  } catch (error) {
    return errorResponse("Unable to read GitHub issue sync", error);
  }
});

export const PUT = withAnyAuth<GitHubIssueSyncStatus>(
  async ({ user, clerkOrgId, clerkUserId }, request) => {
    try {
      const denied = await requireOrgAdmin(clerkOrgId, clerkUserId);
      if (denied) {
        return denied;
      }
      const parsed = await parseBody(request, gitHubIssueSyncSettingsSchema);
      if (parsed.errorResponse) {
        return parsed.errorResponse;
      }
      const result = await githubIssueSyncService.configure(
        user.organizationId,
        user.id,
        parsed.body
      );
      if (!result.ok) {
        return badRequestResponse("Invalid request");
      }
      if (parsed.body.enabled) {
        waitUntil(githubIssueSyncWorker.run(user.organizationId));
      }
      return successResponse(result.value);
    } catch (error) {
      return errorResponse("Unable to configure GitHub issue sync", error);
    }
  }
);
